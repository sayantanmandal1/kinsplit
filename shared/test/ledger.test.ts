import { test } from "node:test";
import assert from "node:assert/strict";
import { allocate, calculateLedger, parseMoney, parseShareValue, splitExpense, type Entry } from "../src/index.js";

const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"];
const members = ids.map(id => ({ id }));
const expense = (amount = 1_000_000): Entry => ({
  id: "expense", kind: "expense", description: "Flights", amount, category: "Travel",
  occurredOn: "2026-10-26", paid: [{ memberId: ids[0], amount }],
  shares: allocate(amount, ids.map((memberId, i) => ({ memberId, value: [4, 2, 3][i] }))),
  createdBy: "san", createdAt: "2026-10-26T12:00:00Z", confirmed: true, voided: false
});
test("Bali ticket override allocates INR 10,000 at 4:2:3 exactly", () => {
  assert.deepEqual(expense().shares.map(p => p.amount), [444445, 222222, 333333]);
});
test("advance is not spending and can exceed all expenses", () => {
  const advance: Entry = { ...expense(), id: "advance", kind: "advance", amount: 20_000_000,
    paid: [], shares: [], fromId: ids[1], toId: ids[0] };
  const ledger = calculateLedger(members, [expense(), advance]);
  assert.equal(ledger.totalExpenses, 1_000_000);
  assert.equal(ledger.advances, 20_000_000);
  assert.equal(ledger.balances[1].net, 19_777_778);
  assert.equal(ledger.balances.reduce((s, b) => s + b.net, 0), 0);
});
test("unconfirmed transfers and voided records do not affect balances", () => {
  const pending: Entry = { ...expense(), kind: "settlement", fromId: ids[1], toId: ids[0], confirmed: false };
  assert.equal(calculateLedger(members, [pending]).totalExpenses, 0);
  assert.equal(calculateLedger(members, [pending]).pendingTransfers, 1_000_000);
  assert.equal(calculateLedger(members, [{ ...expense(), voided: true }]).totalExpenses, 0);
});
test("refunds reduce expenses and reverse the corresponding shares", () => {
  const e = expense();
  const refund: Entry = { ...e, id: "refund", kind: "refund", originalId: e.id };
  assert.equal(calculateLedger(members, [e, refund]).totalExpenses, 0);
  assert.ok(calculateLedger(members, [e, refund]).balances.every(b => b.net === 0));
});
test("all split modes enforce their totals", () => {
  assert.deepEqual(splitExpense(101, { mode: "equal", parts: ids.map(memberId => ({ memberId, value: 0 })) }).map(p => p.amount), [34, 34, 33]);
  assert.throws(() => splitExpense(100, { mode: "percentage", parts: [{ memberId: ids[0], value: 9900 }] }));
  assert.throws(() => splitExpense(100, { mode: "exact", parts: [{ memberId: ids[0], value: 99 }] }));
  assert.throws(() => allocate(100, [{ memberId: ids[0], value: 0 }]));
  assert.throws(() => allocate(100, [{ memberId: ids[0], value: -1 }]));
  assert.throws(() => allocate(100, [{ memberId: ids[0], value: 1 }, { memberId: ids[0], value: 2 }]));
});
test("money rejects ambiguous, unsafe, fractional-paise and negative input", () => {
  assert.equal(parseMoney("10000.50"), 1_000_050);
  for (const invalid of ["-1", "0", "1.001", "1e5", "NaN", "Infinity", "", "01", "1,000", "99999999999999999"]) {
    assert.throws(() => parseMoney(invalid));
  }
});
test("client share parsing never rounds fractional percentages silently", () => {
  assert.equal(parseShareValue("percentage", "33.33"), 3333);
  assert.equal(parseShareValue("exact", "0.00"), 0);
  assert.equal(parseShareValue("weighted", "4"), 4);
  for (const value of ["33.333", "100.01", "-1", "1e2", ""]) assert.throws(() => parseShareValue("percentage", value));
  assert.throws(() => parseShareValue("weighted", "4.5"));
});
test("seeded allocation fuzz: conservation, nonnegative shares and order-independent ties", () => {
  let seed = 41;
  const random = () => (seed = (seed * 48271) % 2147483647);
  for (let run = 0; run < 2000; run++) {
    const amount = random() % 1_000_000_000 + 1;
    const parts = Array.from({ length: random() % 20 + 1 }, (_, i) => ({ memberId: String(i).padStart(3, "0"), value: random() % 10000 + 1 }));
    const result = allocate(amount, parts);
    assert.equal(result.reduce((s, p) => s + p.amount, 0), amount);
    assert.ok(result.every(p => Number.isSafeInteger(p.amount) && p.amount >= 0));
    assert.deepEqual(allocate(amount, [...parts].reverse()).reverse(), result);
  }
});
test("settlement suggestions clear every balance without changing spending", () => {
  const e = expense();
  const first = calculateLedger(members, [e]);
  const transfers = first.settlements.map((s, i): Entry => ({ ...e, ...s, id: `settle-${i}`, kind: "settlement", paid: [], shares: [] }));
  const settled = calculateLedger(members, [e, ...transfers]);
  assert.ok(settled.balances.every(b => b.net === 0));
  assert.equal(settled.totalExpenses, e.amount);
});
