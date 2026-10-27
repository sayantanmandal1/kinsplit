import { allocate, calculateLedger, type Entry, type GroupDetail, type Member, type User } from "@kinsplit/shared";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const demoUser: User = { id: id(10), displayName: "San", username: "san", email: "san@example.com" };
const members: Member[] = [
  { id: id(1), displayName: "San's family", familySize: 4, userId: demoUser.id },
  { id: id(2), displayName: "B's family", familySize: 2, userId: id(20) },
  { id: id(3), displayName: "C's family", familySize: 5, userId: id(30) },
  { id: id(4), displayName: "D", familySize: 1, userId: id(40) }
].map(m => ({ ...m, email: null, phone: null, status: "active" }));
const base = { createdBy: demoUser.id, createdAt: "2026-10-26T12:00:00Z", confirmed: true, voided: false, occurredOn: "2026-10-26" };
const entries: Entry[] = [
  { ...base, id: id(100), kind: "advance", description: "B's trip advance", category: "Other", amount: 20_000_000, fromId: id(2), toId: id(1), paid: [], shares: [] },
  { ...base, id: id(101), kind: "expense", description: "Flights to Bali", category: "Travel", amount: 1_000_000,
    paid: [{ memberId: id(1), amount: 1_000_000 }], shares: allocate(1_000_000, [4, 2, 3].map((value, i) => ({ memberId: id(i + 1), value }))),
    split: { mode: "weighted", parts: [4, 2, 3].map((value, i) => ({ memberId: id(i + 1), value })) } },
  { ...base, id: id(102), kind: "expense", description: "A little home in Ubud", category: "Stay", amount: 3_600_000,
    paid: [{ memberId: id(3), amount: 3_600_000 }], shares: allocate(3_600_000, members.map(m => ({ memberId: m.id, value: m.familySize }))) },
  { ...base, id: id(103), kind: "expense", description: "Dinner by the sea", category: "Food", amount: 480_000,
    paid: [{ memberId: id(4), amount: 480_000 }], shares: allocate(480_000, members.map(m => ({ memberId: m.id, value: m.familySize }))) }
];
export const demoDetail: GroupDetail = {
  group: { id: id(99), name: "Bali Trip 2026", ownerId: demoUser.id, budget: 10_000_000, archived: false, createdAt: base.createdAt, memberCount: 4 },
  members, entries, requests: [], audit: [], ledger: calculateLedger(members, entries)
};
