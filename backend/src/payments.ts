import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { idSchema } from "@kinsplit/shared";
import { authGuard, HttpError } from "./auth.js";
import { one, transaction, type Database } from "./db.js";
import type { Config } from "./config.js";

const providerId = z.string().regex(/^[A-Za-z0-9_]{5,100}$/);
const paymentSchema = z.object({
  id: providerId, order_id: providerId, amount: z.number().int().positive(),
  currency: z.literal("INR"), status: z.enum(["created", "authorized", "captured", "refunded", "failed"])
});
export type ProviderPayment = z.infer<typeof paymentSchema>;
export interface PaymentProvider {
  createOrder(amount: number, receipt: string): Promise<{ id: string; amount: number; currency: string }>;
  getPayment(id: string): Promise<ProviderPayment>;
}
export function signatureValid(payload: string | Buffer, signature: string, secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(payload).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
export function razorpayProvider(config: Config): PaymentProvider {
  async function call(path: string, body?: unknown) {
    const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
      method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { authorization: `Basic ${Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString("base64")}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!response.ok) throw new HttpError(502, "The payment provider could not complete this request. Do not retry if money was debited; contact support.");
    return response.json();
  }
  return {
    async createOrder(amount, receipt) {
      return z.object({ id: providerId, amount: z.number().int(), currency: z.literal("INR") }).parse(await call("orders", { amount, currency: "INR", receipt }));
    },
    async getPayment(id) { return paymentSchema.parse(await call(`payments/${providerId.parse(id)}`)); }
  };
}
type Order = { id: string; user_id: string | null; amount: string; provider_order_id: string | null; status: string };
export async function paymentRoutes(app: FastifyInstance, db: Database, config: Config, provider: PaymentProvider = razorpayProvider(config)) {
  const auth = authGuard(db, config);
  const enabled = () => { if (!config.SUPPORT_ENABLED) throw new HttpError(503, "Developer support payments are not enabled."); };
  app.post("/support/orders", { preHandler: auth, config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } }, async request => {
    enabled();
    const input = z.object({ id: idSchema, amount: z.number().int().min(100).max(10_000_000) }).parse(request.body);
    const existing = await transaction(db, async client => {
      const live = await one(client, "SELECT id FROM users WHERE id=$1 AND verified=true AND deleted_at IS NULL FOR SHARE", [request.user.id]);
      if (!live) throw new HttpError(401, "Your account is no longer active.");
      const inserted = await client.query("INSERT INTO support_orders(id,user_id,amount,status) VALUES($1,$2,$3,'creating') ON CONFLICT(id) DO NOTHING RETURNING id", [input.id, request.user.id, input.amount]);
      if (inserted.rowCount) return null;
      const previous = await one<Order>(client, "SELECT * FROM support_orders WHERE id=$1", [input.id]);
      if (!previous || previous.user_id !== request.user.id || Number(previous.amount) !== input.amount) throw new HttpError(409, "This checkout request ID has already been used.");
      if (!previous.provider_order_id) throw new HttpError(409, "This checkout is being reconciled. Contact support before trying a new payment.");
      return previous;
    });
    if (existing) return { id: existing.provider_order_id, amount: Number(existing.amount), currency: "INR", keyId: config.RAZORPAY_KEY_ID };
    // Persist the attempt before the network call. Ambiguous failures never create duplicate orders on retry.
    const order = await provider.createOrder(input.amount, input.id);
    if (order.amount !== input.amount || order.currency !== "INR") throw new HttpError(502, "The provider returned an incorrect checkout amount.");
    await db.query("UPDATE support_orders SET provider_order_id=$2,status='created',updated_at=now() WHERE id=$1", [input.id, order.id]);
    return { ...order, keyId: config.RAZORPAY_KEY_ID };
  });
  async function record(payment: ProviderPayment, userId?: string) {
    return transaction(db, async client => {
      const order = await one<Order>(client, "SELECT * FROM support_orders WHERE provider_order_id=$1 FOR UPDATE", [payment.order_id]);
      if (!order) throw new HttpError(404, "Payment order not found.");
      if (userId && order.user_id !== userId) throw new HttpError(403, "This payment does not belong to your account.");
      if (Number(order.amount) !== payment.amount || payment.currency !== "INR") throw new HttpError(400, "The payment amount or currency does not match the order.");
      const next = payment.status === "captured" ? "paid" : payment.status === "refunded" ? "refunded" : "authorized";
      if (payment.status !== "captured" && payment.status !== "refunded" && payment.status !== "authorized") throw new HttpError(409, "Payment has not been authorized or captured.");
      if (order.status === "refunded" || order.status === "paid" && next === "authorized") return { status: order.status };
      await client.query("UPDATE support_orders SET payment_id=$2,status=$3,updated_at=now() WHERE id=$1", [order.id, payment.id, next]);
      return { status: next };
    });
  }
  app.post("/support/verify", { preHandler: auth }, async request => {
    enabled();
    const input = z.object({ razorpay_order_id: providerId, razorpay_payment_id: providerId, razorpay_signature: z.string().length(64) }).parse(request.body);
    // SECURITY_NOTE: never trust the browser callback as proof of capture, even with a valid signature.
    if (!signatureValid(`${input.razorpay_order_id}|${input.razorpay_payment_id}`, input.razorpay_signature, config.RAZORPAY_KEY_SECRET)) throw new HttpError(400, "Invalid payment signature.");
    const order = await one<Order>(db, "SELECT * FROM support_orders WHERE provider_order_id=$1 AND user_id=$2", [input.razorpay_order_id, request.user.id]);
    if (!order) throw new HttpError(404, "Payment order not found.");
    const payment = await provider.getPayment(input.razorpay_payment_id);
    if (payment.id !== input.razorpay_payment_id || payment.order_id !== input.razorpay_order_id) throw new HttpError(400, "The payment reference does not match.");
    return record(payment, request.user.id);
  });
  await app.register(async webhook => {
    webhook.removeContentTypeParser("application/json");
    webhook.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
    webhook.post("/support/webhook", { bodyLimit: 65536 }, async request => {
      enabled();
      const signature = request.headers["x-razorpay-signature"];
      if (!Buffer.isBuffer(request.body) || typeof signature !== "string" || !signatureValid(request.body, signature, config.RAZORPAY_WEBHOOK_SECRET)) throw new HttpError(400, "Invalid webhook signature.");
      const event = z.object({ event: z.string(), payload: z.object({ payment: z.object({ entity: paymentSchema }).optional() }) }).parse(JSON.parse(request.body.toString("utf8")));
      if (!["payment.captured", "payment.authorized", "payment.failed"].includes(event.event)) return { received: true, ignored: true };
      if (!event.payload.payment) throw new HttpError(400, "Missing payment information.");
      const incoming = event.payload.payment.entity;
      const payment = await provider.getPayment(incoming.id);
      if (payment.order_id !== incoming.order_id || payment.id !== incoming.id) throw new HttpError(400, "Webhook reference mismatch.");
      if (payment.status === "failed") return { received: true, status: "failed" };
      await record(payment);
      return { received: true };
    });
  });
}
