import { useEffect, useState, type FormEvent } from "react";
import { Leaf, ArrowLeft } from "lucide-react";
import { ApiClient } from "@kinsplit/shared/api";
import { publisher, supportEmail, deletionNotice } from "@kinsplit/shared/privacy";

export function LegalLinks() {
  return <nav className="legal-links" aria-label="Privacy and support"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/delete-account">Delete account</a><a href={`mailto:${supportEmail}`}>Contact</a></nav>;
}
export default function Legal({ api }: { api: ApiClient }) {
  const path = location.pathname;
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deployment, setDeployment] = useState<{ backupRetentionDays: number; logRetentionDays: number; dataRegion: string } | null>(null);
  useEffect(() => {
    let active = true;
    api.request<{ backupRetentionDays: number; logRetentionDays: number; dataRegion: string }>("/config")
      .then(result => { if (active) setDeployment(result); })
      .catch(error => { if (active) setError(`Deployment disclosures unavailable: ${error instanceof Error ? error.message : "Please retry."}`); });
    return () => { active = false; };
  }, [api]);
  const [token, setToken] = useState(() => new URLSearchParams(location.hash.slice(1)).get("delete"));
  useEffect(() => {
    const update = () => { setToken(new URLSearchParams(location.hash.slice(1)).get("delete")); setMessage(""); setError(""); };
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await api.request<{ message: string }>(token ? "/account/delete/confirm" : "/account/delete/request", "POST",
        token ? { token, confirmation: String(data.get("confirmation")) } : { email: String(data.get("email")) });
      setMessage(result.message);
      if (token) { history.replaceState({}, "", "/delete-account"); setToken(null); }
    } catch (error) { setError(error instanceof Error ? error.message : "The request failed. Please retry."); }
    finally { setBusy(false); }
  }
  return <main className="legal-page"><a className="brand" href="/"><span className="brand-mark"><Leaf /></span>kin<span>split</span></a><a className="text-button" href="/"><ArrowLeft size={16} />Back to KinSplit</a>
    {path === "/delete-account" ? <>
      <h1>Delete your KinSplit account</h1><p>KinSplit is published by {publisher}. You can request deletion here without installing the app or remembering your password. We verify ownership by sending a one-time email link; requesting a link alone does not delete anything.</p>
      <h2>What happens to your data</h2><p>{deletionNotice}</p><p>Deletion is immediate after you confirm the email link. You can export your shared trip reports before confirming. This action cannot be undone.</p>
      <form className="form" onSubmit={submit}>{token ? <label className="field"><span>Type DELETE to permanently delete your account</span><input name="confirmation" pattern="DELETE" required disabled={busy} autoComplete="off" /></label> : <label className="field"><span>Your account email</span><input name="email" type="email" maxLength={254} required disabled={busy} autoComplete="email" /></label>}<button className="button primary" disabled={busy}>{busy ? "Working..." : token ? "Permanently delete my account" : "Email a deletion link"}</button></form>
      {message && <p className="alert" role="status">{message}</p>}{error && <p className="alert error" role="alert">{error}</p>}
    </> : path === "/terms" ? <>
      <h1>Terms of use</h1><p>Effective 27 October 2026. KinSplit is provided by {publisher}, operated by Sayantan. Contact <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>
      <h2>A shared ledger, not a financial service</h2><p>KinSplit records INR expenses, advances, refunds and settlement acknowledgements. It is not a bank, wallet, escrow provider, lender, debt collector or payment initiation service. Suggestions are calculations, not proof of debt or payment. Confirm receipt only after independently checking your bank or payment app.</p>
      <h2>Your responsibilities</h2><p>Use your own email, keep your password safe, enter accurate records, obtain permission before sharing other people's contact details, and resolve disputes directly with your group. Do not enter bank credentials, card numbers or sensitive identification documents. Do not abuse invitations, payments, or other users.</p>
      <h2>Group control and corrections</h2><p>Only the creator manages invitations and family membership. Members can record expenses and authorized transfers. Corrections retain a visible history. Removing access does not erase historical allocations. Account deletion follows the policy linked below, including making creator-owned shared trips permanently read-only.</p>
      <h2>Optional support</h2><p>Website-only voluntary support can be sent directly to the developer using your own UPI app, or processed by Razorpay when gateway checkout is enabled. Verify the recipient and amount in your payment app. KinSplit cannot confirm direct UPI payments. A tip does not purchase features, custom development, priority service or equity and is not represented as a tax-deductible donation. Fees may apply. Contact us with your payment reference if you believe a payment is erroneous; applicable consumer rights still apply. KinSplit does not store payment instruments.</p>
      <h2>Availability and limitations</h2><p>Keep exported copies of records you need. We aim for accurate calculations but cannot guarantee continuous availability or independently verify user-entered transactions. These terms do not exclude rights or liabilities that cannot lawfully be excluded. Public launch remains subject to deployment, policy and operational checks.</p>
    </> : <>
      <h1>Privacy policy</h1><p>Effective 27 October 2026. KinSplit is published by {publisher}, operated by Sayantan. For privacy, deletion, or support contact <a href={`mailto:${supportEmail}`}>{supportEmail}</a>. This policy covers the KinSplit Android app and website.</p>
      <h2>Data we collect and why</h2><p>We process your verified email, display name, unique username, password hash and optional unverified phone number to provide and protect your account. We process family memberships, invitations, expense descriptions, dates, amounts, allocations, budgets, transfers, refunds and audit records to calculate and explain shared balances. Network infrastructure processes IP addresses and request metadata for delivery, security and rate limiting. We do not request contacts, location, microphone, camera, advertising identifiers or banking credentials.</p>
      <h2>Who can see it</h2><p>Members with access to a trip can see that trip's financial records, membership details and contact information. Invitation recipients receive the relevant email and trip name. Hosting, database and email providers process the information needed to deliver this service under the operator's configuration. We do not sell personal data or use advertising or tracking analytics SDKs.</p>
      <h2>Payments</h2><p>Direct UPI support opens your payment app with the developer's UPI ID and your chosen amount. KinSplit does not receive a bank confirmation or create an app payment record for that handoff. Your bank and UPI provider process the transfer under their own policies; the recipient may see payer information and transaction records in their banking app. If gateway checkout is enabled, Razorpay processes payment details directly. For gateway payments we retain order/payment references, amount, status and timestamps for reconciliation and fraud prevention; never card data, UPI PINs or bank login details. Account deletion removes the link from those records to your app identity. Banks and payment providers may retain their own records under their policies and legal obligations.</p>
      <h2>Security and local storage</h2><p>Production connections require HTTPS. Passwords are salted and hashed. The website uses a first-party HttpOnly session cookie, with no advertising cookies. Android stores session and offline trip data in OS-protected storage. Offline snapshots are read-only and labelled with their save time, but may be stale. Signing out clears that device's saved app data. Exported reports and shared invitation links should be treated as private.</p>
      <h2>Retention and deletion</h2><p>{deletionNotice}</p><p>Active account data is retained until deletion. Expired sessions and email tokens are removed by scheduled cleanup, within approximately 24 hours after expiry when hosted on Vercel. Unverified accounts become eligible for removal after seven days. Offline copies on another member's device remain until that device reconnects, signs out or removes the app. A removed member cannot fetch new data.</p>
      <h2>Deployment disclosures</h2>{deployment ? <p>Configured data processing region: {deployment.dataRegion}. Configured backup retention: up to {deployment.backupRetentionDays} days. Configured application security log retention: up to {deployment.logRetentionDays} days. These values are operator commitments: database backups, hosting logs and processor settings must be configured accordingly. Deleted information may remain in access-restricted backups until their scheduled expiry; any restoration must reapply deletions before serving users.</p> : <p role="status">Loading hosting region and retention settings...</p>}
      <h2>Your choices and rights</h2><p>You can export trip reports, stop sharing new information, sign out, and delete your account in the app or using our public deletion page. Contact us for correction, access, objection or privacy questions. We verify ownership before acting. KinSplit is not designed for children under 18; adults should enter only the minimum family information needed, not children's individual profiles.</p>
      <h2>International processing and changes</h2><p>Service providers may process data in the regions chosen for deployment, which must be disclosed in the launch configuration. We will update this policy when providers, purposes or retention practices change. No statement here substitutes for required legal review.</p>
    </>}
    {path !== "/delete-account" && error && <p className="alert error" role="alert">{error}</p>}
    <LegalLinks /><p className="muted">{publisher} · KinSplit</p>
  </main>;
}
