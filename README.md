# KinSplit

**Less math. More memories.**

An original, India-first family expense splitter: a Node.js/PostgreSQL API, responsive React website, and Expo/React Native Android client. INR only, English only. No settlement money is moved by the app.

**Status: release candidate, not an approved public launch.** Core accounting, account deletion, website support-payment verification and deployment/release configuration are implemented. Local tests use PostgreSQL and explicit payment fixtures. Hosted email/payments, signed native installation/update tests, provider retention settings and Google Play approval still require verification. Do not put customer data in the local development deployment.

Hosted release-candidate endpoints: [website](https://kinsplit-web.vercel.app)
and [API health](https://kinsplit-api.vercel.app/health). The Vercel deployments
use a separate Supabase free-plan database in Mumbai, verified database TLS,
a private application schema and a restricted runtime login. Cloud SMTP
authentication and hosted HTTP/browser smoke checks passed; actual mailbox
delivery and complete authenticated hosted journeys remain unverified. See the
[deployment evidence and remaining gates](DEPLOYMENT.md#hosted-verification-2026-10-27).

## Layout

```text
backend/       Fastify API, SQL migration, email delivery, reports, integration tests
web/           React/Vite website, light/dark responsive interface
mobile/        Expo native client, encrypted read-only offline cache
shared/        API types, client, validation and exact-paise accounting
scripts/       Non-overwriting local configuration setup
compose.yaml   PostgreSQL and development-only Mailpit
```

The requested `apple-design` skill is installed in the project. UI uses system fonts, restrained teal/neutral colors, accessible native controls, immediate press feedback, and reduced-motion/transparency preferences. No remote fonts, stock-image dependencies, or paid design services.

## Local setup (PowerShell)

Use **Node.js 24 LTS**, npm, and Docker Desktop with Linux containers. Node 25 can run the current build but produces an engine warning in a transitive package.

```powershell
npm ci
npm run setup
docker compose -p kinsplit-dev up -d --wait
npm run db:migrate
```

`setup` generates a random development PostgreSQL password and creates ignored environment files without overwriting existing files. Never commit those files. Use the examples for deployment; replace every `<REPLACE_ME>` locally.

If your ignored backend configuration has been changed to hosted credentials,
do not use it for these local migrations or tests. Use an isolated development
database instead; the test suite creates and drops fixture schemas. Hosted
runtime credentials intentionally cannot run migrations. Keep the separately
ignored migration configuration administrator-only.

Start API and website in **separate terminals**:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

- Website: http://localhost:5173
- API readiness: http://localhost:3001/health
- Mailpit inbox: http://localhost:8025

Register, open the verification email in Mailpit, click its link, and confirm verification before signing in. Forgotten-password messages also go to Mailpit. Mailpit is not a production email provider.

“Explore a sample trip” is an explicitly read-only demonstration. It does not create real accounts, groups, or payment records.

Stop the local database and mail containers when finished:

```powershell
docker compose -p kinsplit-dev stop
```

### Android development

```powershell
npm run dev:mobile
```

Use a compatible Expo Go installation or a development build with an Android emulator. The generated mobile environment uses `http://10.0.2.2:3001`, which routes to the host machine from the standard Android emulator.

For a physical phone, set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` to reachable development URLs. Bind the API to a reachable interface only on a trusted development network and scope your firewall rule appropriately. A computer's `localhost` is not the phone's `localhost`.

**Release builds require HTTPS URLs** and reject development HTTP configuration at runtime. Set the production URLs before building. Native debug compilation and selected API 36 emulator journeys now pass in CI. Production signing, physical-device behavior and Play submission still require validation. The explicit CI fixture mode is restricted to exact emulator origins and rejected by production configuration.

Verification and password reset open the website. Return to the app afterward. Invitations can open the installed app via `kinsplit://join?invite=...`, or be pasted into its invitation field. Verified App Links are generated for the configured HTTPS website's `/join` path; the website still needs your real Play signing certificate association. Automatic post-install deferred linking is not implemented.

## Implemented workflows

### Accounts and group membership

- Required verified email, password of 12–128 characters, display name.
- Unique username, generated randomly when omitted. Optional Indian phone number, explicitly **unverified**.
- Email/password login, one-time email verification and password reset.
- Web sessions use HttpOnly cookies; native sessions use OS-protected SecureStore.
- Creator chooses their family's size when creating a trip; optional trip budget.
- Creator adds email- or phone-linked pending families and can record expenses before they join.
- Only the creator can create invitation links, add/remove families, approve claims or set family sizes.
- Email-targeted invitations require the matching verified email and explicit acceptance.
- General-link and phone-only claims require creator approval. Typing a phone number never grants access to another family's records.
- Creator assigns shares to link joiners before approval. A general request can be linked to a pending family.
- Links expire after seven days; old general links can be revoked when generating a replacement.
- Device sharing/copying supports WhatsApp or messaging without paid automated SMS/WhatsApp APIs.
- Removing access does not remove historical shares, balances, or audit records.
- Creator can restore a previously joined member or archive/reopen the trip.

No other members can access a pending claim's financial history before approval.

### Accounting

- Family-size weights by default, editable for each individual expense.
- Equal-per-family, weighted, percentage and exact-amount splits.
- Live share preview, deterministic rounding, multiple payers.
- Advances and settlements recorded independently from expenses.
- A recipient must confirm a transfer entered by someone else. Recording money received by your own family confirms it immediately.
- Pending transfers remain visible but do not alter balances.
- Refunds link to original expenses. Partial refunds use remaining original payer/share allocations, preventing cumulative over-refunds.
- Corrections use reversal with a reason plus a new record, rather than silently editing financial history.
- Family-size changes do not rewrite existing expenses.
- Greedy settlement suggestions reduce transfers without changing balances. They are **not guaranteed to be the mathematically minimum number of transfers** and never initiate a payment.
- Search/type filters, web date filtering, category totals, optional budget and audit history.
- Excel, PDF and Word exports contain expenses, per-family allocations, advances, pending/voided status, net balances, suggested settlements and change history.
- Active trip data refreshes approximately every 15 seconds in the foreground. This is polling, not push/realtime delivery.
- Mobile caches the last opened trip and group list in OS-protected storage. When network access fails, the saved snapshot is read-only and labelled with its timestamp. It cannot remotely reflect revoked membership while offline.

#### Your Bali example

San represents 4 people, B represents 2, C represents 5, D represents 1.

For INR 10,000 of tickets covering only San/B/C, override C's weight to 3:

| Family | Expense weight | Allocated share |
|---|---:|---:|
| San | 4 | INR 4,444.45 |
| B | 2 | INR 2,222.22 |
| C | 3 | INR 3,333.33 |
| D | excluded | INR 0.00 |
| Total | 9 | INR 10,000.00 |

If B previously sent San INR 200,000 and San confirmed receipt:

- Trip expenses remain **INR 10,000**, not INR 210,000.
- B has a net credit of **INR 197,777.78**.
- San has a net debt of **INR 194,444.45**.
- C owes **INR 3,333.33**.
- D is all square.

An advance can exceed trip expenses. The unused advance correctly creates money owed back.

Every API amount is an integer in **paise**, never a floating-point rupee amount. Weighted multiplication/division uses `BigInt`; rounding ties use stable member IDs. Transaction payloads store the original allocation, not a mutable reference to family size.

API writes lock the group row inside a PostgreSQL transaction. Client-generated transaction UUIDs prevent duplicate retry submissions. Reusing a transaction UUID for a different payload returns a conflict.

### Reports

The website downloads `.xlsx`, `.pdf`, or `.docx`. The native app downloads a report to a temporary cache file, opens the OS share sheet, then deletes that temporary file.

Spreadsheet text is protected against formula injection. PDF uses standard built-in fonts: amounts are labelled `INR`; comprehensive non-Latin-name rendering will need embedded licensed Unicode fonts before adding languages.

### Developer support

The website offers optional personal tips from INR 1 to INR 100,000. With gateway
checkout disabled, it opens a `upi://pay` link addressed to `msayantan05@okicici`.
Compatible phones choose the handler; a default app cannot be guaranteed.
Desktop users and phones without a handler can copy the UPI ID. Users must
verify the bank-displayed recipient and amount. No payment success, app payment
record, entitlement or trip-balance change is inferred from this handoff.
Real UPI app/device testing remains required.

Razorpay checkout remains disabled until `SUPPORT_ENABLED=true` and complete
merchant credentials are configured; that flag controls the gateway, not the
direct personal-tip link. Orders are priced on the server and persisted before
contacting the provider. Browser signatures and raw-body webhook signatures are
checked; a separate provider lookup must confirm capture before a gateway
payment is labelled paid. Authorized payments are not treated as captured.
Replays are idempotent and late authorization events cannot downgrade captured records.

Merchant approval/KYC and transaction charges are external requirements; this is not a promise of free payment processing. Ambiguous order-creation failures are deliberately not silently retried. Reconcile them using the provider dashboard before a user makes another payment. No patron entitlement or custom-development purchase is implemented. Payment tests use explicit provider fixtures, not a live gateway.

Mobile does not offer an external payment button. Any donation/patron billing flow needs current Google Play policy review before enabling. Voluntary tips do not purchase guaranteed modifications or privileged support.

## Validation

With PostgreSQL and the generated backend environment available:

```powershell
npm test
npm run typecheck
npm run build
npm run export --workspace mobile
npx playwright install chromium
npm run test:e2e
```

API tests create a uniquely named schema, apply the migration, and remove **only that test schema** afterward. They do not delete your development groups. A failed process may leave a schema with a `test_` prefix for manual inspection.

Tests cover weighted-ticket overrides, advance exclusion, refund conservation, all split modes, multiple payers, transfer confirmation, membership claims, authorization, CSRF, archive/removal history, password resets, export file signatures/content and malformed inputs. Seeded property tests exercise 2,000 allocations.

Browser E2E starts an isolated PostgreSQL schema, a loopback-only fixture inbox and a production website build. It never adds test routes to the production API. It tests real registration/verification/login, weighted preview and saved expenses, advance exclusion, report downloads, refunds, archival, both deletion paths and phone-width dark/reduced-motion navigation. The account flow also tests public hash-link navigation and modal focus restoration. Generated reports and screenshot evidence are in ignored test output.

Additional website regressions cover 12 viewports from 320px phones through
1920px desktops and short landscape windows, registration and sample-trip tabs,
a visible sample-trip exit, no nested trip-list scrollbar, and support-dialog
reflow at 200% root text size. Direct-UPI checks assert the exact recipient,
currency and decimal amount, friendly validation and clipboard failures, and
never claim bank-confirmed success. Necessary content and dialog scrolling is
preserved; this matrix is not a guarantee for every browser or physical device.

Android export verifies Metro/Hermes bundling, **not** a signed APK/AAB or actual SecureStore/sharing behavior on a device. Native CI compiles a debug APK and runs Maestro login, creation, expense and offline-snapshot journeys on an API 36 emulator. A green native CI result is required before automatic production publishing. These selected journeys are not exhaustive device testing.

On 27 October 2026, [CI run 40525642751](https://github.com/sayantanmandal1/kinsplit/actions/runs/40525642751)
passed the 43 API/accounting/client tests, four browser journeys, all typechecks,
dependency audit, Hermes export, APK compilation and both native journeys.
The emulator signed in, created a four-person family trip, saved an INR 10,000
expense, then relaunched with the fixture API stopped and displayed the saved
trip in read-only offline mode. Native ledger and offline screenshots were
reviewed from the run artifact. The APK uses test signing and fixture endpoints;
it is not a customer release. File sharing, real signed updates, native deletion,
deep links and broader accessibility/device coverage remain separate gates.

Local browser validation also exercised registration through real Mailpit SMTP, verification, cookie login, trip/family creation, the 4:2:3 preview, expense persistence and a confirmed INR 200,000 advance. The resulting UI showed INR 10,000 spending and INR 194,444.45 owed by the recipient family. Desktop light mode and phone-width dark/reduced-motion navigation were checked without horizontal overflow.

## Configuration and safeguards

See the environment examples in [backend](backend/.env.example), [web](web/.env.example) and [mobile](mobile/.env.example).

- SMTP is configurable. A limited provider free tier may be suitable; production email delivery and your domain are not guaranteed permanently free.
- Production requires HTTPS web URLs, verified PostgreSQL TLS, and TLS/STARTTLS SMTP.
- Use the Vercel API function entry for serverless hosting, not the long-running local server. Rate limits are stored atomically in PostgreSQL so multiple instances share quotas. Raw IP addresses are not persisted in that counter table. Signed web-proxy identities are validated; Vercel's overwritten client-IP header is trusted only when its `VERCEL=1` platform variable is present. Do not set that variable on another host without changing the trust policy.
- Passwords use salted scrypt. Session and email tokens are random and stored only as hashes.
- Parameterized SQL, request-size limits, validation, Helmet headers, fixed-origin CORS, cookie CSRF checks and rate limits are enabled.
- The web Vercel configuration supplies CSP, HSTS, `X-Content-Type-Options`, frame protection, Referrer-Policy and Permissions-Policy. Verify them on the actual deployed origin as part of launch checks.
- Credentials and request bodies are not logged; errors return a generic message and request ID.
- Export files contain private financial information. Users must share them carefully.
- PostgreSQL credentials are local development credentials only. Use a managed secret mechanism and least-privilege database roles in production.
- SecureStore is tied to the device. Android backup is disabled. Offline data is removed on local sign-out.
- No advertising SDK, analytics SDK, contact scraping, automated SMS or paid exchange-rate integration is included.

## Before public launch

1. Use the approved KinSplit name, Sayonara Labs publisher and `com.sayonaralabs.kinsplit` identifier. Confirm naming rights and obtain your domain; approval here is not a trademark check.
2. Follow [deployment and publishing instructions](DEPLOYMENT.md), including migrations, verified TLS, backup expiry, deletion-aware restores, monitoring and daily cleanup.
3. Configure and test SMTP, sender-domain verification, delivery failures and recovery with your real provider.
4. Re-run `npm run audit` and all checks. The registry currently flags Expo's
   `deepmerge@4.3.1` with GHSA-gcqx-w48m-w2h4; no patched upstream release is
   available. Installation applies a hash-guarded local mitigation that writes
   own data properties instead of invoking prototype setters. Regression tests
   cover prototype poisoning and Expo merge compatibility. The audit command
   verifies all three patched artifacts before accepting only this exact
   advisory and its dependency-chain findings; any other finding or missing
   patch fails. Raw `npm audit` still reports the registry advisory because it
   does not inspect patched code. Remove this temporary mitigation when a
   compatible upstream fix is available; never use `npm audit fix --force` to
   downgrade Expo or disable the audit.
5. Review the public privacy/terms/deletion pages with the actual hosting and retention disclosures. Complete accurate Play Data safety and content-rating forms. Deletion erases identity and access, preserves shared amounts, and permanently archives creator-owned shared trips.
6. Enable optional payments only after merchant approval and real test-mode checkout, cancellation, failure, capture, webhook/replay and refund/reconciliation checks.
7. Publish the domain association, review the [store listing draft](mobile/store/listing.md), and capture final real-native screenshots. Original icons/splash and feature artwork are included.
8. Test real Android devices: accessibility/text scaling, keyboards, deep links, session expiry, exports/sharing, installation/update, offline/reconnection and account deletion. CI smoke coverage does not replace these checks.
9. Run a deployed two-origin web-proxy/backend E2E, including real email links, cookie persistence, report downloads and provider failures. Local proxy tests do not prove a hosted deployment.
10. Produce a properly signed AAB, complete required internal/closed testing and Play review, then explicitly enable automated production publication. This repository does not bypass platform verification, fees or review.

This is an expense ledger, not a wallet, bank, escrow service or payment processor. Members should verify actual receipt of money before confirming a transfer.
