import pg from "pg";
import nodemailer from "nodemailer";
import { connectionOptions } from "../backend/src/db.ts";

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function verifyDatabase() {
  const pool = new pg.Pool({
    ...connectionOptions({
      DATABASE_URL: required("DATABASE_URL"),
      DATABASE_TLS: true,
      DATABASE_CA_CERT: process.env.DATABASE_CA_CERT
    }),
    max: 1,
    connectionTimeoutMillis: 15000,
    statement_timeout: 15000,
    options: "-c default_transaction_read_only=on"
  });
  try {
    const tls = await pool.query("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()");
    if (tls.rows[0]?.ssl !== true) throw new Error("Database did not confirm TLS.");
    const tables = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name"
    );
    const schema = await pool.query("SELECT current_schema() AS name");
    console.log(JSON.stringify({
      service: "database",
      verified: true,
      readOnly: true,
      schema: schema.rows[0].name,
      tableCount: tables.rowCount,
      tables: tables.rows.slice(0, 30).map(row => row.table_name)
    }));
  } finally {
    await pool.end();
  }
}

async function verifyMail() {
  const port = Number(required("SMTP_PORT"));
  if (![465, 587].includes(port)) throw new Error("SMTP requires port 465 or 587.");
  const transport = nodemailer.createTransport({
    host: required("SMTP_HOST"),
    port,
    secure: port === 465,
    requireTLS: true,
    auth: { user: required("SMTP_USER"), pass: required("SMTP_PASSWORD") },
    tls: { rejectUnauthorized: true },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000
  });
  try {
    await transport.verify();
    console.log(JSON.stringify({ service: "smtp", verified: true, messageSent: false }));
  } finally {
    transport.close();
  }
}

const results = await Promise.allSettled([verifyDatabase(), verifyMail()]);
for (const [index, result] of results.entries()) {
  if (result.status === "rejected") {
    // SECURITY_NOTE: Provider errors can contain credentials or server identities.
    const code = result.reason?.code;
    console.error(JSON.stringify({
      service: index === 0 ? "database" : "smtp",
      verified: false,
      code: typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "VERIFICATION_FAILED"
    }));
    process.exitCode = 1;
  }
}
