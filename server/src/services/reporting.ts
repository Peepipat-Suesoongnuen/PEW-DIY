/**
 * Inventory Reporting service (Sprint 3 F-09, FR-20):
 * Read-only aggregates over persisted equipment, borrowing_requests, and loans.
 */
import type { Pool } from "pg";
import { isRequestExpired } from "./borrowing-request";
import { listEquipment, type EquipmentView } from "./catalog";
import { businessDateInZone, isLoanOverdue } from "./loan";

export interface ReportFilter {
  category?: string;
  from?: string;
  to?: string;
}

export class ReportingError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly safeMessage: string,
  ) {
    super(code);
    this.name = "ReportingError";
  }
}

function validCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}

export function validateReportFilter(input: {
  category?: unknown;
  from?: unknown;
  to?: unknown;
}): ReportFilter {
  const invalid = (message: string) => new ReportingError(400, "VALIDATION_ERROR", message);
  let category: string | undefined;
  if (input.category !== undefined) {
    if (typeof input.category !== "string") throw invalid("Invalid category.");
    category = input.category.trim();
    if (category.length > 60) throw invalid("category must be at most 60 characters.");
  }
  const parseDate = (value: unknown, name: "from" | "to"): string | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !validCalendarDate(value)) {
      throw invalid(`Invalid ${name} date.`);
    }
    return value;
  };
  const from = parseDate(input.from, "from");
  const to = parseDate(input.to, "to");
  if (from && to && from > to) throw invalid("from must not be after to.");
  return { category: category || undefined, from, to };
}

export function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export interface ReportItemSummary extends EquipmentView {
  held_units: number;
}

export interface OverdueLoanSummary {
  loan_id: string;
  equipment_id: string;
  equipment_name: string;
  borrower_username: string;
  quantity_borrowed: number;
  due_on: string;
  days_overdue: number;
}

export interface InventoryReportSummary {
  generated_at: string;
  business_date: string;
  inventory: {
    total_items: number;
    active_items: number;
    retired_items: number;
    total_units: number;
    held_units: number;
    available_units: number;
    unavailable_active_items: number;
  };
  requests: {
    pending_count: number;
    approved_count: number;
    rejected_count: number;
    cancelled_count: number;
    checked_out_count: number;
    expired_count: number;
  };
  loans: {
    active_count: number;
    return_pending_count: number;
    returned_count: number;
    overdue_count: number;
  };
  items: ReportItemSummary[];
  overdue_loans: OverdueLoanSummary[];
  filters: ReportFilter;
  categories: string[];
}

function diffDays(today: string, dueOn: string): number {
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000));
}

export class ReportingService {
  constructor(
    private readonly pool: Pool,
    private readonly options: { timeZone?: string; now?: () => Date } = {},
  ) {}

  async getSummary(filter: ReportFilter = {}): Promise<InventoryReportSummary> {
    const tz = this.options.timeZone || "Asia/Bangkok";
    const now = (this.options.now ?? (() => new Date()))();
    const today = businessDateInZone(now, tz);

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

      const rawItems = await listEquipment(client, { status: "ALL", sort: "name_asc", category: filter.category });
      const categoriesResult = await client.query(
        `SELECT DISTINCT category FROM equipment WHERE category IS NOT NULL AND BTRIM(category) <> '' ORDER BY category ASC`,
      );
      const categories = categoriesResult.rows.map((row) => String(row.category));
      let active_items = 0;
      let retired_items = 0;
      let total_units = 0;
      let available_units = 0;
      let unavailable_active_items = 0;
      const items: ReportItemSummary[] = rawItems.map((item) => {
        if (item.catalog_status === "ACTIVE") {
          active_items++;
          if (item.quantity_available === 0) unavailable_active_items++;
        } else {
          retired_items++;
        }
        total_units += item.quantity_total;
        available_units += item.quantity_available;
        return {
          ...item,
          held_units: item.quantity_total - item.quantity_available,
        };
      });
      const held_units = total_units - available_units;

      const reqParams: unknown[] = [];
      const reqConditions: string[] = [];
      if (filter.category) {
        reqParams.push(filter.category);
        reqConditions.push(`LOWER(BTRIM(e.category)) = LOWER(BTRIM($${reqParams.length}))`);
      }
      if (filter.from) {
        reqParams.push(filter.from);
        reqConditions.push(`(r.created_at AT TIME ZONE 'Asia/Bangkok')::date >= $${reqParams.length}::date`);
      }
      if (filter.to) {
        reqParams.push(filter.to);
        reqConditions.push(`(r.created_at AT TIME ZONE 'Asia/Bangkok')::date <= $${reqParams.length}::date`);
      }
      const reqRows = await client.query(
        `SELECT r.approval_status, r.expires_at, EXISTS (SELECT 1 FROM loans l WHERE l.request_id = r.id) AS fulfilled
         FROM borrowing_requests r
         JOIN equipment e ON e.id = r.equipment_id
         ${reqConditions.length ? `WHERE ${reqConditions.join(" AND ")}` : ""}`,
        reqParams,
      );
      const requests = {
        pending_count: 0,
        approved_count: 0,
        rejected_count: 0,
        cancelled_count: 0,
        checked_out_count: 0,
        expired_count: 0,
      };
      for (const r of reqRows.rows) {
        if (r.fulfilled) requests.checked_out_count++;
        else if ((r.approval_status === "PENDING" || r.approval_status === "APPROVED") && isRequestExpired(r.expires_at, now)) {
          requests.expired_count++;
        } else if (r.approval_status === "PENDING") requests.pending_count++;
        else if (r.approval_status === "APPROVED") requests.approved_count++;
        else if (r.approval_status === "REJECTED") requests.rejected_count++;
        else if (r.approval_status === "CANCELLED") requests.cancelled_count++;
      }

      const loanParams: unknown[] = [];
      const loanConditions: string[] = [];
      if (filter.category) {
        loanParams.push(filter.category);
        loanConditions.push(`LOWER(BTRIM(e.category)) = LOWER(BTRIM($${loanParams.length}))`);
      }
      if (filter.from) {
        loanParams.push(filter.from);
        loanConditions.push(`(l.checkout_at AT TIME ZONE 'Asia/Bangkok')::date >= $${loanParams.length}::date`);
      }
      if (filter.to) {
        loanParams.push(filter.to);
        loanConditions.push(`(l.checkout_at AT TIME ZONE 'Asia/Bangkok')::date <= $${loanParams.length}::date`);
      }
      const loanRows = await client.query(
        `SELECT l.id, r.equipment_id, e.name AS equipment_name, u.username AS borrower_username,
                l.quantity_borrowed, l.due_on::text AS due_on, l.return_requested_at, l.returned_at
         FROM loans l
         JOIN borrowing_requests r ON r.id = l.request_id
         JOIN equipment e ON e.id = r.equipment_id
         JOIN users u ON u.id = r.borrower_id
         ${loanConditions.length ? `WHERE ${loanConditions.join(" AND ")}` : ""}
         ORDER BY l.due_on ASC, l.id`,
        loanParams,
      );

      const loans = {
        active_count: 0,
        return_pending_count: 0,
        returned_count: 0,
        overdue_count: 0,
      };
      const overdue_loans: OverdueLoanSummary[] = [];

      for (const row of loanRows.rows) {
        const returnedAt = row.returned_at ? new Date(row.returned_at as Date).toISOString() : null;
        const dueOn = String(row.due_on);
        if (returnedAt !== null) {
          loans.returned_count++;
        } else {
          if (row.return_requested_at !== null) {
            loans.return_pending_count++;
          } else {
            loans.active_count++;
          }
          if (isLoanOverdue(dueOn, returnedAt, today)) {
            loans.overdue_count++;
            overdue_loans.push({
              loan_id: String(row.id),
              equipment_id: String(row.equipment_id),
              equipment_name: String(row.equipment_name),
              borrower_username: String(row.borrower_username),
              quantity_borrowed: Number(row.quantity_borrowed),
              due_on: dueOn,
              days_overdue: diffDays(today, dueOn),
            });
          }
        }
      }

      await client.query("COMMIT");

      return {
        generated_at: now.toISOString(),
        business_date: today,
        inventory: {
          total_items: items.length,
          active_items,
          retired_items,
          total_units,
          held_units,
          available_units,
          unavailable_active_items,
        },
        requests,
        loans,
        items,
        overdue_loans,
        filters: filter,
        categories,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async exportSummaryCsv(filter: ReportFilter = {}): Promise<string> {
    const report = await this.getSummary(filter);
    return this.toCsv(report);
  }

  async exportSummary(filter: ReportFilter = {}): Promise<{ csv: string; businessDate: string }> {
    const report = await this.getSummary(filter);
    return { csv: this.toCsv(report), businessDate: report.business_date };
  }

  private toCsv(report: InventoryReportSummary): string {
    const lines: string[] = [
      "section,id,name,category,status,quantity_total,held_units,quantity_available,availability,borrower_username,due_on,days_overdue",
    ];
    for (const item of report.items) {
      lines.push([
        "INVENTORY",
        item.id,
        item.name,
        item.category,
        item.catalog_status,
        item.quantity_total,
        item.held_units,
        item.quantity_available,
        item.availability,
        "",
        "",
        "",
      ].map(escapeCsvCell).join(","));
    }
    for (const loan of report.overdue_loans) {
      lines.push([
        "OVERDUE_LOAN",
        loan.loan_id,
        loan.equipment_name,
        "",
        "",
        "",
        loan.quantity_borrowed,
        "",
        "",
        loan.borrower_username,
        loan.due_on,
        loan.days_overdue,
      ].map(escapeCsvCell).join(","));
    }
    return `${lines.join("\r\n")}\r\n`;
  }
}
