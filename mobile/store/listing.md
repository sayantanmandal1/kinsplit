# KinSplit - proposed Google Play listing

- Publisher: Sayonara Labs
- Package: `com.sayonaralabs.kinsplit`
- Support: msayantan06@gmail.com
- Category: Finance (confirm in Play Console)
- Language: English (India)
- Website/privacy/deletion URLs: set your actual domain before submission.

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

- [icon.png](icon.png): original 512 x 512 store icon.
- [feature-graphic.png](feature-graphic.png): original 1024 x 500 feature graphic.
- Native screenshots: **not yet approved for the store**. The emulator CI generates
  real images under its `android-test-results` artifact. Review and recapture with
  representative sample data, no development overlays, no real customer contacts,
  and the final signed build before uploading. Browser screenshots are not native
  screenshots and must not be presented as such.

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
