import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const origin = "http://127.0.0.1:3101";
const password = "E2E-only-password-for-testing-42";
const email = `san-${randomUUID().slice(0, 8)}@example.com`;
let token;
async function request(path, body) {
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Local capture fixture ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

await request("/auth/register", { displayName: "San", email, password });
const inbox = await fetch(`http://127.0.0.1:3102/?email=${email}`, { signal: AbortSignal.timeout(5000) });
if (!inbox.ok) throw new Error("Cannot read the isolated capture inbox.");
const mail = await inbox.json();
const verification = mail.at(-1)?.text.match(/verify=([A-Za-z0-9_-]+)/)?.[1];
if (!verification) throw new Error("Missing local verification message.");
await request("/auth/verify", { token: verification });
token = (await request("/auth/login", { email, password, client: "mobile" })).token;
if (!token) throw new Error("Local capture login failed.");
const { id } = await request("/groups", { name: "Bali Trip 2026", familySize: 4, budget: 15000000 });
const san = (await request(`/groups/${id}`)).members[0].id;
const b = (await request(`/groups/${id}/members`, { displayName: "Meera & family", familySize: 2, email: "meera@example.com" })).id;
const c = (await request(`/groups/${id}/members`, { displayName: "Arjun & family", familySize: 5, email: "arjun@example.com" })).id;
await request(`/groups/${id}/members`, { displayName: "Diya", familySize: 1, email: "diya@example.com" });
for (const [description, amount, category] of [
  ["Flights to Bali", 4500000, "Travel"],
  ["Seaside villa", 2400000, "Stay"],
  ["Dinner by the beach", 660000, "Food"]
]) {
  await request(`/groups/${id}/entries`, {
    id: randomUUID(), kind: "expense", description, amount, category, occurredOn: "2026-10-28",
    paid: [{ memberId: san, amount }],
    split: { mode: "weighted", parts: [{ memberId: san, value: 4 }, { memberId: b, value: 2 }, { memberId: c, value: 3 }] }
  });
}
await request(`/groups/${id}/entries`, {
  id: randomUUID(), kind: "advance", description: "Meera's trip advance", amount: 2000000,
  fromId: b, toId: san, occurredOn: "2026-10-27"
});
const detail = await request(`/groups/${id}`);
if (detail.ledger.totalExpenses !== 7560000 || detail.ledger.advances !== 2000000) throw new Error("Incorrect capture fixture totals.");
writeFileSync(".tools/store-capture-login.json", JSON.stringify({ email, password }));
console.log("Seeded fictional Bali trip in the isolated local fixture. No hosted data was touched.");
