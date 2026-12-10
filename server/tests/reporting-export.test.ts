import { randomUUID } from "crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createApp } from "../src/routes/auth-routes";
import { configForTests, createTestContext } from "./harness";
import { AuthService } from "../src/services/auth";
import { hashPassword } from "../src/services/password";
import { SessionStore } from "../src/services/session";
import { LoanService } from "../src/services/loan";
import { ReportingService } from "../src/services/reporting";

let pool: Pool;
let auth: AuthService;
let borrowerCookie: string;
let custodianCookie: string;
let app: ReturnType<typeof createApp>;
const config = configForTests();
const suffix = randomUUID();
const borrowerId = `rep-export-b-${suffix}`;
const custodianId = `rep-export-c-${suffix}`;
const prefix = `rep-export-${suffix}`;

async function cleanup() {
  await pool.query(
    `DELETE FROM loans WHERE request_id IN (SELECT id FROM borrowing_requests WHERE borrower_id = $1)`,
    [borrowerId],
  );
  await pool.query(`DELETE FROM borrowing_requests WHERE borrower_id = $1`, [borrowerId]);
  await pool.query(`DELETE FROM equipment WHERE id LIKE $1`, [`${prefix}%`]);
}

beforeAll(async () => {
  ({ pool } = await createTestContext());
  const passwordHash = await hashPassword(randomUUID());
  await pool.query(
    `INSERT INTO users(id, username, password_hash, role) VALUES
      ($1, $2, $3, 'BORROWER'), ($4, $5, $3, 'CUSTODIAN')`,
    [borrowerId, borrowerId, passwordHash, custodianId, custodianId],
  );
  const sessions = new SessionStore(pool, 60, 480);
  borrowerCookie = `${config.session.cookieName}=${(await sessions.create(borrowerId)).rawId}`;
  custodianCookie = `${config.session.cookieName}=${(await sessions.create(custodianId)).rawId}`;
  auth = new AuthService(pool, sessions);
  const now = () => new Date("2026-11-30T18:00:00Z");
  app = createApp({
    auth,
    config,
    loans: new LoanService(pool, { timeZone: "Asia/Bangkok", now }),
    reports: new ReportingService(pool, { timeZone: "Asia/Bangkok", now }),
  });
});

beforeEach(cleanup);

afterAll(async () => {
  if (!pool) return;
  await cleanup();
  await pool.query(`DELETE FROM sessions WHERE user_id IN ($1, $2)`, [borrowerId, custodianId]);
  await pool.query(`DELETE FROM users WHERE id IN ($1, $2)`, [borrowerId, custodianId]);
  await pool.end();
});

describe("F-09 reporting export API", () => {
  it("uses the configured timezone for request and loan date filters", async () => {
    const category = `Timezone-${suffix}`;
    const itemId = `${prefix}-timezone`;
    await pool.query(
      `INSERT INTO equipment(id,name,description,category,quantity_total,image_url,catalog_status)
       VALUES ($1,'Timezone test item','',$2,2,'','ACTIVE')`,
      [itemId, category],
    );

    const pendingRequestId = `${prefix}-timezone-pending`;
    const loanRequestId = `${prefix}-timezone-loan-request`;
    await pool.query(
      `INSERT INTO borrowing_requests(id,borrower_id,equipment_id,quantity_requested,created_at,approval_status,expires_at)
       VALUES
       ($1,$2,$3,1,'2026-11-30T17:00:00Z','PENDING','2026-12-10T00:00:00Z'),
       ($4,$2,$3,1,'2026-11-30T17:00:00Z','APPROVED','2026-12-10T00:00:00Z')`,
      [pendingRequestId, borrowerId, itemId, loanRequestId],
    );
    await pool.query(
      `INSERT INTO loans(id,request_id,quantity_borrowed,checked_out_by,checkout_at,due_on)
       VALUES ($1,$2,1,$3,'2026-11-30T17:00:00Z','2026-12-02')`,
      [`${prefix}-timezone-loan`, loanRequestId, custodianId],
    );

    const summary = await new ReportingService(pool, {
      timeZone: "America/Los_Angeles",
      now: () => new Date("2026-11-30T18:00:00Z"),
    }).getSummary({ category, from: "2026-11-30", to: "2026-11-30" });

    expect(summary.requests.pending_count).toBe(1);
    expect(summary.requests.checked_out_count).toBe(1);
    expect(summary.loans.active_count).toBe(1);
  });

  it("filters persisted reports by category and inclusive Bangkok dates, and exports safe CSV", async () => {
    const itemId = `${prefix}-electronics`;
    const otherItemId = `${prefix}-tools`;
    await pool.query(
      `INSERT INTO equipment(id,name,description,category,quantity_total,image_url,catalog_status)
       VALUES ($1,$2,'','Electronics',3,'','ACTIVE'), ($3,'Other tools','','Tools',2,'','ACTIVE')`,
      [itemId, '=SUM(A1), "Meter"', otherItemId],
    );
    const requestInside = `${prefix}-inside`;
    const requestOutside = `${prefix}-outside`;
    const requestLoan = `${prefix}-loan`;
    await pool.query(
      `INSERT INTO borrowing_requests(id,borrower_id,equipment_id,quantity_requested,created_at,approval_status,expires_at)
       VALUES
       ($1,$2,$3,1,'2026-11-30T17:00:00Z','PENDING','2026-12-10T00:00:00Z'),
       ($4,$2,$3,1,'2026-11-30T16:59:59Z','PENDING','2026-12-10T00:00:00Z'),
       ($5,$2,$3,1,'2026-11-30T17:00:00Z','APPROVED','2026-12-10T00:00:00Z')`,
      [requestInside, borrowerId, itemId, requestOutside, requestLoan],
    );
    await pool.query(
      `INSERT INTO loans(id,request_id,quantity_borrowed,checked_out_by,checkout_at,due_on)
       VALUES ($1,$2,1,$3,'2026-11-30T17:00:00Z','2026-11-25')`,
      [`${prefix}-loan-row`, requestLoan, custodianId],
    );
    const filtered = await request(app)
      .get("/api/reports/summary?category=electronics&from=2026-12-01&to=2026-12-01")
      .set("Cookie", custodianCookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items.map((item: { id: string }) => item.id)).toEqual([itemId]);
    expect(filtered.body.data.categories).toEqual(expect.arrayContaining(["Electronics", "Tools"]));
    expect(filtered.body.data.requests.pending_count).toBe(1);
    expect(filtered.body.data.requests.checked_out_count).toBe(1);
    expect(filtered.body.data.loans.overdue_count).toBe(1);

    const csv = await request(app)
      .get("/api/reports/export?category=Electronics&from=2026-12-01&to=2026-12-01")
      .set("Cookie", custodianCookie);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers["content-disposition"]).toBe(
      'attachment; filename="pewdiy-inventory-report-2026-12-01.csv"',
    );
    expect(csv.headers["cache-control"]).toBe("no-store");
    expect(csv.text.split("\r\n")[0]).toBe(
      "section,id,name,category,status,quantity_total,held_units,quantity_available,availability,borrower_username,due_on,days_overdue",
    );
    expect(csv.text).toContain("\"'=SUM(A1), \"\"Meter\"\"\"");
    expect(csv.text).toContain("OVERDUE_LOAN");
    expect(csv.text).not.toContain(requestOutside);
  });

  it("denies export for anonymous/Borrower and returns a JSON validation error for bad filters", async () => {
    const anonymous = await request(app).get("/api/reports/export");
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe("UNAUTHENTICATED");
    expect(anonymous.text).not.toContain("section,id,name");

    const borrower = await request(app).get("/api/reports/export").set("Cookie", borrowerCookie);
    expect(borrower.status).toBe(403);
    expect(borrower.body.error.code).toBe("FORBIDDEN");
    expect(borrower.text).not.toContain("section,id,name");

    const badDate = await request(app)
      .get("/api/reports/summary?from=2026-02-30")
      .set("Cookie", custodianCookie);
    expect(badDate.status).toBe(400);
    expect(badDate.body.error).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(badDate.body.error.requestId).toBeTruthy();

    const arrayCategory = await request(app)
      .get("/api/reports/export?category=Tools&category=Electronics")
      .set("Cookie", custodianCookie);
    expect(arrayCategory.status).toBe(400);
    expect(arrayCategory.body.error.code).toBe("VALIDATION_ERROR");
  });
});
