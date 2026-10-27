import { test } from "node:test";
import assert from "node:assert/strict";
import { connectionOptions } from "../src/db.js";

test("database URL options cannot weaken explicit verified TLS", () => {
  const config = connectionOptions({
    DATABASE_URL: "postgresql://user:password@localhost/test?sslmode=no-verify&ssl=false&sslrootcert=untrusted&application_name=kinsplit",
    DATABASE_TLS: true
  });
  assert.deepEqual(config.ssl, { rejectUnauthorized: true });
  const url = new URL(config.connectionString!);
  assert.deepEqual([...url.searchParams], [["application_name", "kinsplit"]]);
});

test("provider CA augments verified TLS without disabling hostname checks", () => {
  const ca = "<REPLACE_ME>";
  const config = connectionOptions({
    DATABASE_URL: "postgresql://localhost/test",
    DATABASE_TLS: true,
    DATABASE_CA_CERT: ca
  });
  assert.deepEqual(config.ssl, { rejectUnauthorized: true, ca });
});

test("local development can retain explicitly disabled database TLS", () => {
  assert.equal(connectionOptions({ DATABASE_URL: "postgresql://localhost/test", DATABASE_TLS: false }).ssl, false);
  assert.throws(() => connectionOptions({ DATABASE_URL: "https://localhost/test", DATABASE_TLS: true }), /PostgreSQL/);
});
