# KinSplit deployment and Android publishing

This is an operator guide, not evidence that these external systems are already
configured. Never put secrets in commits, screenshots, issue comments or chat.
Use Vercel/GitHub environment secrets. Use Node.js 24 LTS for both Vercel projects.

## Hosted verification (2026-10-27)

- Website: https://kinsplit-web.vercel.app
- API: https://kinsplit-api.vercel.app; direct and website-proxied health returned
  200 with `{"status":"ok"}`.
- Supabase organization plan confirmed free; a new KinSplit project was created
  in Mumbai without modifying the existing inactive project. Version 3 is
  applied to the private `kinsplit` schema (12 tables).
- PostgreSQL certificate/hostname verification passed from Vercel with the
  official Supabase CA. Incoming database SSL enforcement is enabled.
  PUBLIC/anonymous/authenticated Data API roles lack schema access. The runtime
  login has no superuser, database/role creation, RLS bypass or schema creation
  rights.
- Gmail SMTP TLS authentication passed from Vercel without sending email.
  Local raw TCP checks timed out; the corporate network was not bypassed and
  certificate verification was never disabled.
- Hosted checks passed: unauthorized account/trip requests and maintenance
  calls, blocked internal proxy routes, rejected cross-origin writes, security
  headers and disabled support payments. Chromium loaded registration at
  desktop and 390px phone widths without runtime errors or horizontal overflow.
- Android release URL variables point to these endpoints. Play publishing
  remains disabled. No signed-device or Play submission verification is implied.
- Still required: actual verification/reset email delivery, authenticated
  hosted accounting/invite/export/deletion journeys, provider backup/log
  retention verification, signed Android acceptance and external payment/Play
  prerequisites. These smoke checks are not a complete hosted E2E pass.

## Two Vercel projects, one database

Create separate projects from the same private repository:

| Project | Root directory | Configuration |
|---|---|---|
| Website | `web` | [web/vercel.json](web/vercel.json) |
| Backend | `backend` | [backend/vercel.json](backend/vercel.json) |

Enable access to files outside the root directory for both projects
(`sourceFilesOutsideRootDirectory=true`) so the shared
workspace and root lockfile are included. Keep install/build overrides consistent
with these files. The backend uses a conventional Node function at `api/index.ts`.
Its function configuration explicitly includes `../shared/**` so the workspace
package is present at runtime, not just during installation.
Do not deploy `src/server.ts` as a persistent process. It lazily prepares one
Fastify instance per function, shares concurrent initialization and reuses a
bounded database pool. Startup failures return 503 and allow a later retry.
The backend configuration sets `NODEJS_HELPERS=0` so Fastify owns raw request
bodies, including exact webhook bytes. Do not remove that setting. The website
proxy supports Vercel's request helpers separately.

Vercel Fluid Compute reduces cold-start impact, but **does not guarantee zero cold
starts or unlimited free hosting**. Confirm current plan terms, function/body
limits, CPU quotas, commercial-use eligibility and scheduling limits. Donations
do not make a payment gateway free. Place compute near the database in a region
available on your plan and disclose the actual database, compute, mail and backup
processing locations.

### Backend environment

Use [backend/.env.example](backend/.env.example) as the complete key list:

- `NODE_ENV=production`.
- `DATABASE_URL`: managed PostgreSQL URL; preferably its verified-TLS pooler
  endpoint for serverless usage. Keep migration/admin credentials separate from
  the least-privilege runtime role. Never disable certificate validation.
- `DATABASE_TLS=true`, `DATABASE_POOL_MAX=3` initially. Total connections scale
  with function instances: check your provider's limit and pooler mode.
- `DATABASE_CA_CERT`: optional provider-issued PEM CA, obtained through the
  provider's authenticated dashboard or documented HTTPS download. Supabase
  requires its database CA for full verification. Keep certificate and hostname
  verification enabled; never trust a certificate obtained from an unverified
  database connection. Connection-string SSL options cannot override these
  explicit settings.
- `WEB_ORIGIN` and `PUBLIC_WEB_URL`: the exact canonical HTTPS website origin,
  with no trailing path. Do not use wildcard origins.
- SMTP host/port/auth, a verified sender in `MAIL_FROM`, and TLS. Port 465 uses
  `SMTP_SECURE=true`; port 587 uses required STARTTLS.
- `PROXY_SHARED_SECRET`: a randomly generated secret with at least 32 characters.
- `CRON_SECRET`: a different random secret of at least 32 characters. Vercel cron
  sends it in the Authorization header.
- `DATA_REGION`: your actual processing locations, not the placeholder text.
- `BACKUP_RETENTION_DAYS` / `LOG_RETENTION_DAYS`: real commitments, 1-30 days.
  Defaults are seven; configure provider expiry to match. Setting environment
  values does **not** itself change provider backup/log retention.
- `SUPPORT_ENABLED=false` initially. Add complete Razorpay keys and webhook
  secret only after approval and test-mode verification. This flag gates
  Razorpay checkout; the website can still offer an optional direct UPI tip.
  Direct UPI handoffs are not verified payments and never create ledger entries
  or bank-confirmed payment records. Test app handling on a real phone and use
  the displayed copyable UPI ID when no handler is available.
- `PLAY_STORE_URL`: leave empty until a real listing is available.

Run `npm run db:migrate` from a trusted environment with the deployment
configuration before switching production traffic. The migration is serialized
with an advisory lock. Function startup requires schema version 3 and does not
migrate on customer requests. Do not run destructive migrations from Vercel
preview deployments or point preview/test suites at the production database.

For a non-mutating connection check, run
`node --env-file-if-exists=backend/.env --import tsx scripts/verify-services.mjs` from the
repository root. This verifies PostgreSQL certificates and session TLS, lists
table names in the connection's current schema without reading application rows,
and verifies SMTP login
without sending email. It always requires TLS, regardless of local development
settings. Failures report only service names and sanitized error codes.
If a local corporate network blocks database or SMTP ports, run this check in
the authorized hosting environment; a local timeout does not establish whether
the same credentials work from Vercel. Do not disable TLS to bypass a timeout.

For Supabase, keep application tables in a private `kinsplit` schema, not the
Data API's exposed `public` schema. The runtime login should have only schema
usage and table SELECT/INSERT/UPDATE/DELETE, without ownership, schema creation,
role administration or RLS bypass. Grant only SELECT on `schema_migrations`.
Revoke schema/table access from PUBLIC, `anon` and `authenticated`; do not add
the private schema to PostgREST's exposed schemas. Set the runtime role's
`search_path` to `kinsplit` and enable Supabase's incoming SSL enforcement.
Run future migrations with a separate administrator connection whose
`search_path` is explicitly `kinsplit`; the runtime login intentionally cannot
run DDL. Keep administrator credentials outside the deployed application.
Both Vercel function configurations use Mumbai (`bom1`); confirm your plan
supports that region before deployment.

### Website environment

- `API_ORIGIN`: exact HTTPS backend origin, not your website origin and not a
  URL containing `/api`.
- `PUBLIC_WEB_URL`: the same canonical website origin used by the backend.
- `PROXY_SHARED_SECRET`: the same secret used by the backend.

The production browser always calls same-origin `/api`, not a cross-site API
cookie. The server proxy forwards requests, cookies and report bytes to the
fixed API origin and signs client-IP metadata. It never accepts a caller-selected
upstream host and does not proxy webhook or maintenance routes.
Public frontend variables must never contain a backend credential.

Preview URLs need a matching isolated backend/origin configuration. A preview is
not implicitly trusted by the production API. Redirect alternate website domains
to the canonical domain rather than trying to share sessions across them.

### Cleanup, retention and monitoring

The backend cron calls `/internal/maintenance` daily. Anonymous calls receive
401. It removes expired sessions, challenges, invitations and rate counters,
and abandoned unverified accounts eligible after seven days. The local persistent
server runs cleanup hourly instead. Check cron logs and alert when a daily run is
missed; do not assume configuration alone proves it ran.

Account deletion immediately removes credentials, sessions and contact data;
solo creator trips are deleted. Shared amounts and opaque foreign-key identities
remain for ledger integrity. Free-text descriptions authored by the deleted
account and nested audit payloads in affected trips are redacted. Shared trips
owned by that account become permanently read-only. This deliberately sacrifices
audit detail to avoid nested identity leaks. Other users' independently authored
text and previously exported files cannot be reliably scrubbed automatically.

Configure access-restricted backup expiry and log deletion at each provider.
Maintain a restricted deletion/reconciliation process for restores: a backup
must not resurrect deleted accounts into public service. Do a restore rehearsal.
Do not claim these external controls are implemented merely because the privacy
page displays the configured retention days.

Monitor `/health`, error/request IDs, mail failures, database connection usage,
cron completion and payment reconciliation. Do not log request bodies, tokens,
connection strings or payment instruments.

### Hosted acceptance checklist

- `/health` is 200 only with a working database and applied migrations.
- Register, receive a real email, verify, sign in, reset password, and confirm old
  sessions are invalid. Test from both a browser and the signed Android app.
- Confirm HTTPS headers, exact-origin CSRF checks, cookie flags, bounded inputs,
  shared quotas across instances, and unauthorized membership rejection.
- Run the Bali 4:2:3 expense and INR 200,000 advance across two real accounts.
  Verify spending remains INR 10,000, then exercise reports/refund/correction.
- Check `/privacy`, `/terms`, `/delete-account`, hash-based deletion links,
  shared-trip pseudonymization, cron execution and backup/log settings.
- Verify binary reports fit the current Vercel response-size/time limits at your
  expected trip sizes. The entire trip is currently returned as one snapshot.
- Complete real Razorpay test-mode custom-amount checkout and signed webhook
  tests before live mode; review dashboard reconciliation and refund procedures.
- Do not enable payments in the mobile client without a fresh Play policy review.

## Automatic Android build and production publication

[The workflow](.github/workflows/release.yml) runs on pushes and pull requests:

1. Clean install, dependency audit, all TypeScript projects, accounting/API tests,
   production-browser E2E and Android Hermes export.
2. Android debug compilation followed by API 36 emulator journeys using pinned
   Maestro on a fresh runner. The APK passes between jobs as a run-scoped artifact,
   keeping Gradle's build files from exhausting the emulator runner's disk.
   The test emulator requests a 2 GiB data partition, but API 36 enforces a
   larger image minimum. The disposable emulator runner removes its unused
   preinstalled .NET SDK before setup to reserve space for that minimum.
   No local developer SDK installation is removed.
   The test-only schema/inbox never ships in either production entry point.
   CI saves native screenshots and a **test-only debug APK**; neither is a signed
   Play release. Inspect output for overlays, layout and keyboard problems.
   When a native journey fails, the helper also attempts bounded emulator-log
   and screenshot capture in the native test artifact, preserving its exit code.
   The test-only APK embeds its JavaScript and disables development-server
   loading through `KINSPLIT_NATIVE_TEST=true`. Native journeys do not require
   Metro, including the offline relaunch. It still uses a debug signing key,
   not the production upload key. Its embedded bundle uses release mode without
   DevTools. `EXPO_PUBLIC_NATIVE_TEST=true` permits only the exact emulator fixture
   origins; app configuration rejects that flag for production builds.
   Normal local debug builds are unchanged.
3. For a `main` or `master` push only, with `PLAY_PUBLISH_ENABLED=true`, build a
   signed AAB and submit it **directly to the production track**, as requested.
   Either failed prerequisite job blocks publication.

The first successful complete verification run is
[40525642751](https://github.com/sayantanmandal1/kinsplit/actions/runs/40525642751)
on 27 October 2026, at commit `190cae3`. Verification, APK compilation and
online/offline API 36 emulator journeys passed; production publication was
intentionally skipped. The native artifact contains reviewed ledger and offline
screenshots. This proves selected test-endpoint workflows, not production
signing, live integrations, real-device updates or full store readiness.
Complete the remaining hosted and signed-device checks before enabling publishing.
An AAB is the Play upload format; Google generates device-specific APKs. The
debug APK artifact is for CI/testing, not customers.

### One-time prerequisites

For first-time signing, private GitHub secret entry, a build-only AAB/APK workflow
and manual closed-test upload, follow the
[beginner walkthrough](mobile/store/FIRST-RELEASE.md). The build-only workflow
never submits to Play and does not require a Google service-account key.

1. Create your Play Console account using your correct legal identity. As checked
   on 27 October 2026, Google lists a US$25 one-time registration fee. Sayonara
   Labs is the proposed public publisher name, not a substitute for legal
   verification or an assertion of a registered company.
2. Create the app with package `com.sayonaralabs.kinsplit`. Complete store listing,
   content rating, app access instructions, privacy/deletion URLs and accurate
   Data safety declarations. Provide a maintained review account where required.
3. Enroll in Play App Signing; create and safely back up a separate upload key.
   Keep the same upload identity for updates. Never commit keystores or keys.
4. Manually upload the first properly signed bundle and complete platform setup.
   New personal accounts created after 13 November 2023 generally require at
   least **12 opted-in closed testers continuously for 14 days**, then production
   access approval. Verify requirements in your own console.
5. Enable the Google Play Android Developer API, create a service account, and
   grant only the needed release permissions for this one app. Do not give the
   service account owner/admin rights over your cloud organization.
6. Finish internal/closed testing and real signed-device installation/update,
   offline-storage, sharing, deletion and deep-link checks. Capture final native
   screenshots from that build. Review the [listing draft](mobile/store/listing.md).

### GitHub settings

Create environment `google-play-production`, restricted to your real release
branch (`main` **or** `master`; avoid operating two independent production
branches). No human approval is required by this workflow's selected policy.
Protect that branch and restrict who can change workflow files or release secrets.

Environment variables:

- `PUBLIC_API_URL`: HTTPS backend origin.
- `PUBLIC_WEB_URL`: canonical HTTPS website origin.

Environment secrets:

- `ANDROID_KEYSTORE_BASE64`: base64 of the Android **upload** keystore.
- `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- `PLAY_SERVICE_ACCOUNT_JSON`: Google service-account JSON with app-scoped release
  permission. Keep it only in the protected environment.

After all prerequisites pass, set repository variable `PLAY_PUBLISH_ENABLED=true`.
Until then, verification runs but the publish job is explicitly skipped.
No Expo token, paid EAS subscription or paid payment integration is required by
this workflow. GitHub-hosted private-repository minutes have quotas and can cost
money after your allowance; Android compilation/emulation is relatively expensive.

### Versioning, signing and failure behavior

- Play `versionCode = 100000 + github.run_number`.
- User-visible version is `1.0.<github.run_number>`.
- Keep this workflow's version-code namespace stable and above every manually
  uploaded version. The first manual test upload should be below the generated
  sequence. Renaming/replacing the workflow or switching release systems requires
  an explicit version-code migration; never reset codes.
- Production jobs are serialized. GitHub may replace an older pending job with a
  newer pending one; running releases are not cancelled. A superseded intermediate
  commit is not guaranteed its own production rollout.
- A rerun uses the same version code. If a submission already reached Play,
  inspect that edit/release before retrying; do not try to upload different bytes
  under an existing version code. A new push gets a new code. Play rejects
  duplicate codes/downgrades instead of silently publishing them.
- Signing material is reconstructed only in a temporary runner path, uses mode
  0600, is never saved as an artifact, and is removed even after failure. The
  config plugin refuses a production build using the template's debug-signing
  fallback. A signed AAB artifact is retained separately for 14 days.
- Google review, managed publishing, account restrictions or outages can delay or
  reject a submission. A successful upload is not a guarantee of instant customer
  availability. Disable `PLAY_PUBLISH_ENABLED` to stop subsequent releases.

The primary production build path is this GitHub workflow. Expo development /
manual profiles are secondary; manual production builds must use the same
version-code sequence, release URLs and explicit signing environment.

### Android verified links

Publish `/.well-known/assetlinks.json` on your canonical website with package
`com.sayonaralabs.kinsplit` and the **Play App Signing certificate's SHA-256**
fingerprint (not the upload-key fingerprint). Use relation
`delegate_permission/common.handle_all_urls`. Verify on an installed Play build
with Android App Link diagnostics and a real private invitation.

No certificate fingerprint is guessed or committed here. Until that association
is present, browser invitations, the explicit custom-scheme “Open installed app”
button and pasting invitations remain available.

## Official references

- [Vercel Fastify/functions](https://vercel.com/docs/frameworks/backend/fastify)
- [Vercel trusted request headers](https://vercel.com/docs/headers/request-headers)
- [Play registration and fee](https://support.google.com/googleplay/android-developer/answer/6112435)
- [Personal-account testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Play account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)

Verify current policies again at submission. This guide cannot guarantee a
permanently free hosting plan, zero cold starts, exhaustive test coverage, legal
compliance in every jurisdiction or Google Play approval.
