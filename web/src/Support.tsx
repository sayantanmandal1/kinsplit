import { useState, type FormEvent } from "react";
import { ApiClient } from "@kinsplit/shared/api";
import { formatMoney, parseMoney } from "@kinsplit/shared";
import { ArrowUpRight, Copy } from "lucide-react";

const supportUpiId = "msayantan05@okicici";

type PaymentResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type Checkout = {
  open(): void;
  on(event: "payment.failed", callback: () => void): void;
};
declare global {
  interface Window {
    Razorpay?: new (options: {
      key: string; amount: number; currency: string; order_id: string; name: string;
      description: string; handler: (result: PaymentResult) => void; modal: { ondismiss: () => void };
    }) => Checkout;
  }
}
let loading: Promise<void> | undefined;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!loading) loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => { loading = undefined; script.remove(); reject(new Error("Secure checkout could not load. Check your connection.")); };
    document.head.appendChild(script);
  });
  return loading;
}
export default function Support({ api, enabled }: { api: ApiClient; enabled: boolean }) {
  const [amount, setAmount] = useState("500");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Number(amount) < 1 || Number(amount) > 100_000) {
        throw new Error("Choose an amount from INR 1 to INR 100,000, with at most two decimal places.");
      }
      const paise = parseMoney(amount);
      if (paise < 100 || paise > 10_000_000) throw new Error("Choose an amount from INR 1 to INR 100,000.");
      if (!enabled) {
        const parameters = new URLSearchParams({
          pa: supportUpiId, pn: "KinSplit developer", am: (paise / 100).toFixed(2),
          cu: "INR", tn: "Optional support for KinSplit"
        });
        window.location.assign(`upi://pay?${parameters}`);
        setMessage("Requested your UPI app. If nothing opens, copy the UPI ID and pay from your app. Check your bank before retrying; KinSplit cannot confirm this payment.");
        setBusy(false);
        return;
      }
      const order = await api.request<{ id: string; keyId: string; amount: number; currency: string }>("/support/orders", "POST", { id: crypto.randomUUID(), amount: paise });
      await loadCheckout();
      if (!window.Razorpay) throw new Error("Secure checkout is unavailable.");
      const checkout = new window.Razorpay({
        key: order.keyId, amount: order.amount, currency: order.currency, order_id: order.id,
        name: "Sayonara Labs", description: "Optional support for KinSplit",
        handler: result => {
          void api.request<{ status: string }>("/support/verify", "POST", result)
            .then(result => setMessage(result.status === "paid" ? "Thank you! Your payment was independently verified as captured." : "Your payment is awaiting capture. Do not retry until you check with your payment provider."))
            .catch(error => setError(`Could not verify the payment. Do not pay again until you check your bank. ${error instanceof Error ? error.message : ""}`))
            .finally(() => setBusy(false));
        },
        modal: { ondismiss: () => { setBusy(false); setMessage("Checkout closed. If money was debited, contact support with your payment reference before retrying."); } }
      });
      checkout.on("payment.failed", () => { setBusy(false); setError("Payment failed. Check your bank or payment provider before retrying."); });
      checkout.open();
    } catch (error) { setBusy(false); setError(error instanceof Error ? error.message : "Checkout could not start."); }
  }
  return <div className="support-content"><p>Optional support helps cover running costs and future improvements. No features are locked behind a tip, and a tip does not purchase custom development or priority service.</p>
    <form className="form" onSubmit={submit}><label className="field"><span>Choose your support amount in INR</span><input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} disabled={busy} required /></label>
      {enabled ? <p className="muted">Website payments are processed by Razorpay. Verify the merchant and amount in checkout. Support is entirely optional.</p> : <>
        <div className="upi-recipient"><span className="field"><span>Developer UPI ID</span><strong>{supportUpiId}</strong></span><button type="button" className="button secondary" onClick={() => {
          void navigator.clipboard.writeText(supportUpiId)
            .then(() => { setError(""); setMessage("UPI ID copied. Paste it into your payment app and verify the recipient."); })
            .catch(() => setError("Could not copy the UPI ID. Select and copy the displayed ID manually."));
        }}><Copy size={16} />Copy UPI ID</button></div>
        <p className="muted">On a supported phone, this opens your UPI app or an app chooser. On a computer, copy the UPI ID into your phone's payment app. Verify the recipient's bank-displayed name and amount before paying.</p>
        <p className="muted">A voluntary personal tip only: no purchase, tax-deductible donation, premium access or promised modifications. KinSplit cannot verify direct UPI payments, and tips never affect your trip balances.</p>
      </>}
      <button className="button primary" disabled={busy}>{busy ? "Checkout in progress..." : enabled ? `Support with ${formatMoney(Number(amount) * 100 || 0)}` : <><ArrowUpRight size={17} />Pay with UPI</>}</button></form>
    {message && <p className="alert" role="status">{message}</p>}{error && <p className="alert error" role="alert">{error}</p>}
  </div>;
}
