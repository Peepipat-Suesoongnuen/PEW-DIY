import { performance } from "node:perf_hooks";
import os from "node:os";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { createApp } from "../server/src/routes/auth-routes.ts";
import { migrate } from "../server/src/db/migrations.ts";
import { loadConfig } from "../server/src/config/config.ts";
import { AuthService } from "../server/src/services/auth.ts";
import { SessionStore } from "../server/src/services/session.ts";
import { hashPassword } from "../server/src/services/password.ts";
import { businessDateInZone, LoanService } from "../server/src/services/loan.ts";

const databaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL or DATABASE_URL is required");

const schema = `bench_nfr07_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
const adminPool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
let admin;
let benchmarkPool;
let server;
let publicCountsBefore;
let postgresVersion;
let dataset;
const rows = [];
let benchmarkError;

function percentile(values, nearestRank) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((nearestRank / 100) * sorted.length) - 1;
  return sorted[index];
}

function quoteIdentifier(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function publicRowCounts(client) {
  const tables = await client.query(
    "SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  const counts = {};
  for (const { tablename } of tables.rows) {
    const table = quoteIdentifier(tablename);
    const result = await client.query(`SELECT count(*)::text AS count FROM public.${table}`);
    counts[tablename] = result.rows[0].count;
  }
  return counts;
}

async function verifyIsolatedSearchPath(pool, schema) {
  const clients = [];
  try {
    for (let i = 0; i < 3; i++) clients.push(await pool.connect());
    const results = await Promise.all(clients.map((client) =>
      client.query("SELECT current_schema() AS current_schema, current_schemas(false) AS schemas"),
    ));
    if (results.some(({ rows }) =>
      rows[0]?.current_schema !== schema || rows[0]?.schemas?.includes("public"),
    )) {
      throw new Error("Benchmark connections are not isolated from the public schema");
    }
  } finally {
    clients.forEach((client) => client.release());
  }
}

async function timedFetch(url, cookie) {
  const start = performance.now();
  const response = await fetch(url, { headers: { cookie } });
  if (response.status !== 200) throw new Error(`Probe returned HTTP ${response.status}`);
  const body = await response.json();
  return { elapsed: performance.now() - start, body };
}

function verifyProbe(endpoint, body) {
  if (endpoint.check === "equipment" && (!Array.isArray(body?.data) || body.data.length !== 100)) {
    throw new Error("Equipment benchmark did not return 100 items");
  }
  if (endpoint.check === "summary" && body?.data?.inventory?.total_items !== 100) {
    throw new Error("Report benchmark total_items was not 100");
  }
}

function addCalendarDays(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

async function seedBenchmarkData(client) {
  const benchmarkPassword = randomUUID();
  const passwordHash = await hashPassword(benchmarkPassword);
  await client.query(
    `INSERT INTO users(id, username, password_hash, role) VALUES
      ('bench-borrower','B-A',$1,'BORROWER'),
      ('bench-custodian','C-A',$1,'CUSTODIAN')`,
    [passwordHash],
  );

  const categories = ["Electronics", "Tools", "Sensors", "Robotics", "Measurement"];
  for (let i = 0; i < 100; i++) {
    await client.query(
      `INSERT INTO equipment(id,name,description,category,quantity_total,catalog_status)
       VALUES($1,$2,$3,$4,$5,'ACTIVE')`,
      [`bench-e-${i}`, `Synthetic Item ${i}`, "Synthetic benchmark item", categories[i % categories.length], 5 + (i % 3)],
    );
  }

  const statuses = [
    ...Array(15).fill("APPROVED"),
    ...Array(3).fill("PENDING"),
    ...Array(4).fill("REJECTED"),
    ...Array(3).fill("CANCELLED"),
  ];
  const businessToday = businessDateInZone(new Date(), "Asia/Bangkok");
  for (let i = 0; i < statuses.length; i++) {
    await client.query(
      `INSERT INTO borrowing_requests(id,borrower_id,equipment_id,quantity_requested,purpose_category,purpose_detail,requested_days,approval_status,expires_at)
       VALUES($1,'bench-borrower',$2,1,'PROJECT','Synthetic benchmark',7,$3,now() + interval '7 days')`,
      [`bench-r-${i}`, `bench-e-${i}`, statuses[i]],
    );
  }

  for (let i = 0; i < 15; i++) {
    await client.query(
      `INSERT INTO loans(id,request_id,checked_out_by,quantity_borrowed,checkout_at,due_on)
       VALUES($1,$2,'bench-custodian',1,now() - interval '2 days',$3::date)`,
      [`bench-loan-${i}`, `bench-r-${i}`, addCalendarDays(businessToday, i < 5 ? -10 : 10)],
    );
  }

  return { benchmarkPassword, businessToday };
}

async function verifyBenchmarkData(client, businessToday) {
  const result = await client.query(
    `SELECT
       (SELECT count(*)::int FROM equipment) AS equipment,
       (SELECT count(DISTINCT category)::int FROM equipment) AS categories,
       (SELECT count(*)::int FROM borrowing_requests) AS requests,
       (SELECT count(*)::int FROM loans) AS loans,
       (SELECT count(*)::int FROM loans WHERE returned_at IS NULL AND due_on < $1::date) AS overdue,
       (SELECT count(*)::int FROM borrowing_requests WHERE approval_status = 'PENDING') AS pending,
       (SELECT count(*)::int FROM borrowing_requests WHERE approval_status = 'APPROVED') AS approved,
       (SELECT count(*)::int FROM borrowing_requests WHERE approval_status = 'REJECTED') AS rejected,
       (SELECT count(*)::int FROM borrowing_requests WHERE approval_status = 'CANCELLED') AS cancelled,
       (SELECT count(*)::int FROM borrowing_requests r
        WHERE r.approval_status = 'APPROVED'
          AND EXISTS (SELECT 1 FROM loans l WHERE l.request_id = r.id)) AS fulfilled`,
    [businessToday],
  );
  const dataset = result.rows[0];
  const expected = {
    equipment: 100,
    categories: 5,
    requests: 25,
    loans: 15,
    overdue: 5,
    pending: 3,
    approved: 15,
    rejected: 4,
    cancelled: 3,
    fulfilled: 15,
  };
  for (const [key, count] of Object.entries(expected)) {
    if (dataset[key] !== count) throw new Error(`Benchmark dataset ${key} count was ${dataset[key]}, expected ${count}`);
  }
  return dataset;
}

async function closeServer(target) {
  if (!target?.listening) return;
  await new Promise((resolve, reject) => {
    target.close((error) => error ? reject(error) : resolve());
  });
}

const cleanupErrors = [];
try {
  admin = await adminPool.connect();
  publicCountsBefore = await publicRowCounts(admin);
  await admin.query(`CREATE SCHEMA ${quoteIdentifier(schema)}`);

  benchmarkPool = new pg.Pool({
    connectionString: databaseUrl,
    max: 3,
    options: `-csearch_path=${schema}`,
  });
  await verifyIsolatedSearchPath(benchmarkPool, schema);

  const migrationClient = await benchmarkPool.connect();
  let benchmarkPassword;
  try {
    await migrate(migrationClient);
    const seeded = await seedBenchmarkData(migrationClient);
    benchmarkPassword = seeded.benchmarkPassword;
    dataset = await verifyBenchmarkData(migrationClient, seeded.businessToday);
  } finally {
    migrationClient.release();
  }

  const version = await admin.query("SELECT current_setting('server_version') AS version");
  postgresVersion = version.rows[0].version;

  const config = loadConfig({
    PORT: "3000",
    APP_ORIGIN: "http://127.0.0.1",
    SESSION_COOKIE_NAME: "pewdiy_bench_sid",
    ...process.env,
    DATABASE_URL: databaseUrl,
    SESSION_IDLE_MINUTES: "60",
    SESSION_ABSOLUTE_MINUTES: "480",
  });
  const sessions = new SessionStore(benchmarkPool, 60, 480);
  const auth = new AuthService(benchmarkPool, sessions);
  const app = createApp({
    auth,
    config,
    loans: new LoanService(benchmarkPool, { timeZone: "Asia/Bangkok" }),
  });
  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No benchmark server address");

  const login = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: config.appOrigin },
    body: JSON.stringify({ username: "C-A", password: benchmarkPassword }),
  });
  const setCookie = login.headers.get("set-cookie");
  if (login.status !== 200 || !setCookie) throw new Error("Benchmark custodian login failed");
  const cookie = setCookie.split(";")[0];

  const base = `http://127.0.0.1:${address.port}`;
  const endpoints = [
    { name: "GET /api/equipment", url: `${base}/api/equipment?status=ALL&sort=name_asc`, check: "equipment" },
    { name: "GET /api/reports/summary", url: `${base}/api/reports/summary`, check: "summary" },
  ];
  for (const endpoint of endpoints) {
    for (let i = 0; i < 2; i++) {
      const warmup = await timedFetch(endpoint.url, cookie);
      verifyProbe(endpoint, warmup.body);
    }

    const timings = [];
    for (let i = 0; i < 20; i++) {
      const result = await timedFetch(endpoint.url, cookie);
      timings.push(result.elapsed);
      verifyProbe(endpoint, result.body);
    }

    const min = Math.min(...timings);
    const p50 = percentile(timings, 50);
    const p95 = percentile(timings, 95);
    const max = Math.max(...timings);
    if (p95 > 2000) throw new Error(`${endpoint.name} p95 ${p95.toFixed(2)} ms exceeds 2000 ms`);
    rows.push({ name: endpoint.name, min, p50, p95, max });
  }
} catch (error) {
  benchmarkError = error;
} finally {
  try {
    await closeServer(server);
  } catch (error) {
    cleanupErrors.push(error);
  }
  try {
    if (benchmarkPool) await benchmarkPool.end();
  } catch (error) {
    cleanupErrors.push(error);
  }
  if (admin) {
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${quoteIdentifier(schema)} CASCADE`);
      const verified = await admin.query("SELECT to_regnamespace($1) AS schema", [schema]);
      if (verified.rows[0]?.schema !== null) throw new Error("Temporary benchmark schema cleanup verification failed");

      const publicCountsAfter = await publicRowCounts(admin);
      if (publicCountsBefore && JSON.stringify(publicCountsBefore) !== JSON.stringify(publicCountsAfter)) {
        throw new Error("Public schema row counts changed during the benchmark");
      }
    } catch (error) {
      cleanupErrors.push(error);
    }
    admin.release();
  }
  try {
    await adminPool.end();
  } catch (error) {
    cleanupErrors.push(error);
  }
}

if (benchmarkError) cleanupErrors.unshift(benchmarkError);
if (cleanupErrors.length === 1) throw cleanupErrors[0];
if (cleanupErrors.length > 1) {
  throw new AggregateError(cleanupErrors, "Benchmark failed or cleanup verification was unsuccessful");
}

console.log(`Node: ${process.version}`);
console.log(`PostgreSQL: ${postgresVersion}`);
console.log(`OS: ${os.type()} ${os.release()} (${os.version()})`);
console.log(`Dataset: ${dataset.equipment} equipment across ${dataset.categories} categories, ${dataset.requests} requests, ${dataset.loans} loans, ${dataset.overdue} overdue loans`);
console.log(`Requests: ${dataset.fulfilled} approved/fulfilled, ${dataset.pending} pending, ${dataset.rejected} rejected, ${dataset.cancelled} cancelled`);
console.table(rows.map((row) => ({
  endpoint: row.name,
  min_ms: row.min.toFixed(2),
  p50_ms: row.p50.toFixed(2),
  p95_ms: row.p95.toFixed(2),
  max_ms: row.max.toFixed(2),
  target_ms: 2000,
})));
console.log("Temporary schema cleanup: PASS (to_regnamespace = null)");
console.log(`Public schema row counts: unchanged (${Object.keys(publicCountsBefore).length} tables)`);
console.log("RESULT PASS");
