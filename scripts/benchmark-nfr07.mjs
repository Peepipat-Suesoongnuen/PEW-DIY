import { performance } from "node:perf_hooks";
import os from "node:os";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { createApp } from "../server/src/routes/auth-routes.ts";
import { createPool } from "../server/src/db/pool.ts";
import { migrate } from "../server/src/db/migrations.ts";
import { loadConfig } from "../server/src/config/config.ts";
import { AuthService } from "../server/src/services/auth.ts";
import { SessionStore } from "../server/src/services/session.ts";
import { hashPassword } from "../server/src/services/password.ts";
import { LoanService } from "../server/src/services/loan.ts";

const databaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL or DATABASE_URL is required");

const pool = createPool(databaseUrl);
const schema = `bench_nfr07_${Date.now()}_${randomUUID().slice(0, 8)}`;
const admin = pool;

function percentile(values, nearestRank) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = nearestRank === 95 ? Math.ceil(0.95 * sorted.length) - 1 : nearestRank === 50 ? Math.ceil(0.50 * sorted.length) - 1 : 0;
  return sorted[index];
}

async function timedFetch(url, cookie) {
  const start = performance.now();
  const response = await fetch(url, { headers: { cookie } });
  const elapsed = performance.now() - start;
  const body = await response.json();
  if (!response.ok) throw new Error(`Probe failed: ${response.status}`);
  return { elapsed, body };
}

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`SET search_path TO "${schema}"`);
  await migrate(admin);

  const benchmarkPassword = randomUUID();
  await admin.query(`INSERT INTO users(id, username, password_hash, role) VALUES
    ('bench-b-a','bench-b-a',$1,'BORROWER'),
    ('bench-c-a','bench-c-a',$1,'CUSTODIAN')`, [await hashPassword(benchmarkPassword)]);

  const categories = ["Electronics", "Tools", "Sensors", "Robotics", "Measurement"];
  for (let i = 0; i < 100; i++) {
    await admin.query(
      `INSERT INTO equipment(id,name,description,category,quantity_total,catalog_status)
       VALUES($1,$2,$3,$4,$5,'ACTIVE')`,
      [`bench-e-${i}`, `Synthetic Item ${i}`, "Synthetic benchmark item", categories[i % categories.length], 5 + (i % 3)],
    );
  }

  for (let i = 0; i < 25; i++) {
    await admin.query(
      `INSERT INTO borrowing_requests(id,borrower_id,equipment_id,quantity_requested,purpose_category,purpose_detail,requested_days,approval_status,expires_at)
       VALUES($1,'bench-b-a',$2,1,'PROJECT','Synthetic benchmark',7,$3,now() + interval '7 days')`,
      [`bench-r-${i}`, `bench-e-${i % 100}`, i % 4 === 0 ? "APPROVED" : "PENDING"],
    );
  }
  for (let i = 0; i < 15; i++) {
    await admin.query(
      `INSERT INTO borrowing_requests(id,borrower_id,equipment_id,quantity_requested,purpose_category,purpose_detail,requested_days,approval_status,expires_at)
       VALUES($1,'bench-b-a',$2,1,'PROJECT','Synthetic benchmark',7,'APPROVED',now() + interval '7 days')`,
      [`bench-loan-request-${i}`, `bench-e-${i % 100}`],
    );
    await admin.query(
      `INSERT INTO loans(id,request_id,quantity_borrowed,checkout_at,due_on,return_requested_at)
       VALUES($1,$2,1,now() - interval '${i % 5 === 0 ? 30 : 2} days',$3::date,NULL)`,
      [`bench-loan-${i}`, `bench-loan-request-${i}`, i % 5 === 0 ? "2026-11-01" : "2026-12-20"],
    );
  }

  const config = loadConfig({ ...process.env, SESSION_IDLE_MINUTES: "60", SESSION_ABSOLUTE_MINUTES: "480" });
  const sessions = new SessionStore(admin, 60, 480);
  const auth = new AuthService(admin, sessions);
  const app = createApp({ auth, config, loans: new LoanService(admin, { timeZone: "Asia/Bangkok" }) });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No benchmark server address");

  const login = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: config.appOrigin },
    body: JSON.stringify({ username: "bench-c-a", password: benchmarkPassword }),
  });
  const setCookie = login.headers.get("set-cookie");
  if (!login.ok || !setCookie) throw new Error("Benchmark custodian login failed");
  const cookie = setCookie.split(";")[0];

  const base = `http://127.0.0.1:${address.port}`;
  const endpoints = [
    { name: "GET /api/equipment", url: `${base}/api/equipment?status=ALL&sort=name_asc`, check: "100" },
    { name: "GET /api/reports/summary", url: `${base}/api/reports/summary`, check: "summary" },
  ];
  const rows = [];
  for (const endpoint of endpoints) {
    for (let i = 0; i < 2; i++) await timedFetch(endpoint.url, cookie);
    const timings = [];
    let lastBody = null;
    for (let i = 0; i < 20; i++) {
      const result = await timedFetch(endpoint.url, cookie);
      timings.push(result.elapsed);
      lastBody = result.body;
    }
    if (endpoint.check === "100" && (!Array.isArray(lastBody?.data) || lastBody.data.length !== 100)) throw new Error("Equipment benchmark did not return 100 items");
    if (endpoint.check === "summary" && lastBody?.data?.inventory?.total_items !== 100) throw new Error("Report benchmark total_items was not 100");
    const min = Math.min(...timings);
    const p50 = percentile(timings, 50);
    const p95 = percentile(timings, 95);
    const max = Math.max(...timings);
    if (p95 > 2000) throw new Error(`${endpoint.name} p95 ${p95.toFixed(2)} ms exceeds 2000 ms`);
    rows.push({ name: endpoint.name, min, p50, p95, max });
  }
  await new Promise((resolve) => server.close(resolve));

  console.log(`Node ${process.version}; PostgreSQL benchmark; OS ${os.type()} ${os.release()}`);
  console.log("Dataset: 100 equipment, 25 requests, 15 loans, 5 overdue loans");
  console.table(rows.map((r) => ({ endpoint: r.name, min_ms: r.min.toFixed(2), p50_ms: r.p50.toFixed(2), p95_ms: r.p95.toFixed(2), max_ms: r.max.toFixed(2), target_ms: 2000 })));
  console.log("RESULT PASS");
} finally {
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  const verified = await admin.query("SELECT to_regnamespace($1) AS schema", [schema]);
  if (verified.rows[0]?.schema !== null) throw new Error("Temporary benchmark schema cleanup verification failed");
  await pool.end();
}

function randomBytesHex() {
  return randomUUID().replace(/-/g, "");
}

async function fetchJson(url, cookie) {
  const response = await fetch(url, { headers: { cookie } });
  return response.json();
}
