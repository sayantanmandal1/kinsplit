import { z } from "zod";

export const moneySchema = z.number().int().min(1).max(1_000_000_000_000);
export const idSchema = z.uuid();
export const nameSchema = z.string().trim().min(1).max(100);
export const phoneSchema = z.string().regex(/^\+91[6-9]\d{9}$/);
export const emailSchema = z.email().max(254).transform(value => value.toLowerCase());
export const passwordSchema = z.string().min(12).max(128);
export const splitModeSchema = z.enum(["weighted", "equal", "percentage", "exact"]);
export type SplitMode = z.infer<typeof splitModeSchema>;
export const splitInputSchema = z.object({
  mode: splitModeSchema,
  parts: z.array(z.object({
    memberId: idSchema,
    value: z.number().int().min(0).max(1_000_000_000_000)
  })).min(1).max(100)
});
export type SplitInput = z.infer<typeof splitInputSchema>;
export interface Portion { memberId: string; amount: number }
export interface Member {
  id: string; displayName: string; email: string | null; phone: string | null;
  familySize: number; userId: string | null; status: "pending" | "active" | "removed";
}
export interface User { id: string; email: string; username: string; displayName: string }
export interface Group {
  id: string; name: string; ownerId: string; budget: number | null; archived: boolean;
  createdAt: string; memberCount?: number;
}
export interface Entry {
  id: string; kind: "expense" | "refund" | "advance" | "settlement";
  description: string; amount: number; category: string; occurredOn: string;
  paid: Portion[]; shares: Portion[]; fromId?: string; toId?: string;
  originalId?: string; split?: SplitInput; createdBy: string; createdAt: string;
  confirmed: boolean; voided: boolean;
}
export interface JoinRequest { id: string; userId: string; displayName: string; email: string }
export interface Audit { id: string; action: string; actorName: string; createdAt: string; detail: Record<string, unknown> }
export interface GroupDetail {
  group: Group; members: Member[]; entries: Entry[]; requests: JoinRequest[];
  audit: Audit[]; ledger: Ledger;
}
export interface Balance {
  memberId: string; paid: number; share: number; sent: number; received: number; net: number;
}
export interface Ledger {
  totalExpenses: number; grossExpenses: number; refunds: number; advances: number;
  pendingTransfers: number; balances: Balance[];
  settlements: { fromId: string; toId: string; amount: number }[];
  categories: Record<string, number>;
}

export function parseMoney(value: string): number {
  if (!/^(0|[1-9]\d{0,10})(\.\d{1,2})?$/.test(value.trim())) {
    throw new Error("Enter a positive INR amount with at most two decimal places.");
  }
  const [whole, fraction = ""] = value.trim().split(".");
  const amount = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
  return moneySchema.parse(amount);
}

export function formatMoney(paise: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
}

export function parseShareValue(mode: SplitMode, value: string): number {
  if (mode === "equal") return 1;
  if (mode === "weighted") {
    if (!/^(0|[1-9]\d{0,11})$/.test(value)) throw new Error("Weights must be nonnegative whole numbers.");
    const weight = Number(value);
    if (weight > 1_000_000_000_000) throw new Error("Weight is too large.");
    return weight;
  }
  const amount = /^0(?:\.0{1,2})?$/.test(value) ? 0 : parseMoney(value);
  if (mode === "percentage" && amount > 10000) throw new Error("Each percentage must be between 0 and 100.");
  return amount;
}

export function allocate(amount: number, parts: { memberId: string; value: number }[]): Portion[] {
  moneySchema.parse(amount);
  if (parts.length === 0 || new Set(parts.map(p => p.memberId)).size !== parts.length) {
    throw new Error("Choose distinct participants.");
  }
  for (const part of parts) {
    if (!Number.isSafeInteger(part.value) || part.value < 0) throw new Error("Invalid split weight.");
  }
  const total = parts.reduce((sum, p) => sum + BigInt(p.value), 0n);
  if (total === 0n) throw new Error("At least one participant needs a positive share.");
  // SECURITY_NOTE: integer arithmetic conserves every paise; ties use stable member IDs.
  const rows = parts.map(p => ({
    memberId: p.memberId,
    amount: Number(BigInt(amount) * BigInt(p.value) / total),
    remainder: BigInt(amount) * BigInt(p.value) % total
  }));
  let remaining = amount - rows.reduce((sum, p) => sum + p.amount, 0);
  const ranked = [...rows].sort((a, b) => a.remainder === b.remainder
    ? a.memberId.localeCompare(b.memberId) : a.remainder > b.remainder ? -1 : 1);
  for (const row of ranked) {
    if (remaining-- <= 0) break;
    row.amount += 1;
  }
  return rows.map(({ memberId, amount: value }) => ({ memberId, amount: value }));
}

export function splitExpense(amount: number, input: SplitInput): Portion[] {
  const { mode, parts } = splitInputSchema.parse(input);
  moneySchema.parse(amount);
  if (new Set(parts.map(p => p.memberId)).size !== parts.length) throw new Error("Duplicate participant.");
  if (mode === "exact") {
    if (parts.reduce((sum, p) => sum + p.value, 0) !== amount) throw new Error("Exact shares must equal the expense.");
    return parts.map(p => ({ memberId: p.memberId, amount: p.value }));
  }
  if (mode === "percentage" && parts.reduce((sum, p) => sum + p.value, 0) !== 10_000) {
    throw new Error("Percentages must add up to 100.00%.");
  }
  return allocate(amount, parts.map(p => ({ ...p, value: mode === "equal" ? 1 : p.value })));
}

export function calculateLedger(members: Pick<Member, "id">[], entries: Entry[]): Ledger {
  const balances = new Map<string, Balance>(members.map(m => [m.id, {
    memberId: m.id, paid: 0, share: 0, sent: 0, received: 0, net: 0
  }]));
  const ledger: Ledger = {
    totalExpenses: 0, grossExpenses: 0, refunds: 0, advances: 0, pendingTransfers: 0,
    balances: [], settlements: [], categories: {}
  };
  const member = (id: string) => {
    const balance = balances.get(id);
    if (!balance) throw new Error("Ledger references an unknown member.");
    return balance;
  };
  for (const entry of entries) {
    if (entry.voided) continue;
    moneySchema.parse(entry.amount);
    if (entry.kind === "expense" || entry.kind === "refund") {
      for (const portions of [entry.paid, entry.shares]) {
        if (portions.reduce((sum, p) => sum + p.amount, 0) !== entry.amount) throw new Error("Unbalanced ledger entry.");
      }
      const sign = entry.kind === "refund" ? -1 : 1;
      ledger.totalExpenses += sign * entry.amount;
      if (sign === 1) ledger.grossExpenses += entry.amount;
      else ledger.refunds += entry.amount;
      ledger.categories[entry.category] = (ledger.categories[entry.category] ?? 0) + sign * entry.amount;
      for (const p of entry.paid) member(p.memberId).paid += sign * p.amount;
      for (const p of entry.shares) member(p.memberId).share += sign * p.amount;
    } else {
      if (!entry.confirmed) { ledger.pendingTransfers += entry.amount; continue; }
      if (!entry.fromId || !entry.toId || entry.fromId === entry.toId) throw new Error("Invalid money transfer.");
      member(entry.fromId).sent += entry.amount;
      member(entry.toId).received += entry.amount;
      if (entry.kind === "advance") ledger.advances += entry.amount;
    }
  }
  ledger.balances = [...balances.values()].map(b => ({ ...b, net: b.paid - b.share + b.sent - b.received }));
  for (const b of ledger.balances) {
    if (![b.paid, b.share, b.sent, b.received, b.net].every(Number.isSafeInteger)) throw new Error("Ledger exceeds supported precision.");
  }
  if (ledger.balances.reduce((sum, b) => sum + b.net, 0) !== 0) throw new Error("Ledger does not balance.");
  if (![ledger.totalExpenses, ledger.grossExpenses, ledger.refunds, ledger.advances, ledger.pendingTransfers, ...Object.values(ledger.categories)].every(Number.isSafeInteger)) {
    throw new Error("Trip totals exceed supported precision.");
  }
  const creditors = ledger.balances.filter(b => b.net > 0).map(b => ({ id: b.memberId, amount: b.net }));
  const debtors = ledger.balances.filter(b => b.net < 0).map(b => ({ id: b.memberId, amount: -b.net }));
  const sort = (a: { id: string; amount: number }, b: { id: string; amount: number }) => b.amount - a.amount || a.id.localeCompare(b.id);
  creditors.sort(sort); debtors.sort(sort);
  let c = 0, d = 0;
  while (c < creditors.length && d < debtors.length) {
    const amount = Math.min(creditors[c].amount, debtors[d].amount);
    ledger.settlements.push({ fromId: debtors[d].id, toId: creditors[c].id, amount });
    creditors[c].amount -= amount; debtors[d].amount -= amount;
    if (!creditors[c].amount) c++;
    if (!debtors[d].amount) d++;
  }
  return ledger;
}
