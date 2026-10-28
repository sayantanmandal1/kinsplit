# KinSplit - proposed Google Play listing

- Publisher: Sayonara Labs
- Package: `com.sayonaralabs.kinsplit`
- Support: msayantan06@gmail.com
- Category: Finance (confirm in Play Console)
- Language: English (India)
- Website: https://kinsplit-web.vercel.app
- Privacy: https://kinsplit-web.vercel.app/privacy
- Deletion: https://kinsplit-web.vercel.app/delete-account
- Verify these URLs and their disclosures again before submission.

## App name

KinSplit

## Short description

Split trip expenses fairly by family, with advances and clear shared balances.

## Full description

Good company. Fair shares.

KinSplit helps families and friends keep one clear record of a shared trip.
Represent your family with a single membership, then split each expense by the
people it covers. Two children don't need tickets? Adjust that expense's weights
without changing the rest of the trip.

- Family-size, equal, percentage and exact splits, with a preview before saving.
- Multiple payers for the same purchase.
- Advances and settlements kept separate from trip spending.
- Receipt confirmation before someone else's recorded transfer affects balances.
- Partial refunds and visible corrections, without silently rewriting history.
- Private invitations, verified-email accounts and creator-controlled membership.
- Shared balances, category insights, budgets and suggested settlements.
- Excel, PDF and Word reports for keeping or sharing your records.
- An encrypted, read-only snapshot of your last opened trip when offline.
- Light and dark themes, without advertising or contact-book access.

KinSplit currently supports INR and English. It is an expense ledger, not a wallet:
it does not transfer money, collect debts or verify bank payments. Always check
your bank or payment app before confirming receipt.

## Listing assets

See the [first-release walkthrough](FIRST-RELEASE.md) for signing, screenshot
formats and closed-test upload. Four high-resolution screenshots concern
promotional eligibility; do not populate unsupported device sections with
resized phone captures.

- [icon.png](icon.png): original 512 x 512 store icon.
- [feature-graphic.png](feature-graphic.png): original 1024 x 500 feature graphic.
- [Native screenshot drafts](screenshots/README.md): four real captures each for
  phone, 7-inch tablet, 10-inch tablet and Android desktop, using fictional data.
  **Not yet approved against the final signed build.** Compare before upload and
  recapture changed UI. Android XR assets are not supplied or validated. Browser
  screenshots are not native screenshots and must not be presented as such.

Use the original teal/cream leaf icon consistently for the launcher and listing.
Capture the final signed native build in this order: trip overview with family
balances, family-size expense preview (4:2:3), advance recorded separately from
spending, family memberships, insights and report sharing. Use fictional names
and data, readable system text and no development overlays, real emails or UPI
payment screens. Review both light/dark status-bar contrast and phone cropping.
Do not use the website's UPI support page as an Android store screenshot; that
payment handoff is website-only pending Play-policy review.

## Data safety preparation (not an attestation)

Review against the final deployed services and current Play definitions:

- Account identity: name, email, optional phone and username.
- User financial records: trip expenses, transfers and allocations.
- User-generated content: descriptions and audit history.
- Network/security metadata: IP addresses and operational request metadata.
- Encryption in transit: required by production configuration.
- Advertising identifiers, location and contact-book collection: not requested.
- Deletion: available in-app and publicly at `/delete-account`.
- No sale of personal data or advertising/tracking SDKs is implemented.

Do not blindly select “no data collected” or “no financial information.” Check
whether each processor qualifies as a service provider under Google's current
sharing definition. The owner must complete accurate declarations after actual
hosting, email, payment, backup and logging settings are known.
