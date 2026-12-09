import { useCallback, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Link } from "react-router-dom";
import { api, ApiError, type InventoryReportSummary, type ReportFilter } from "../lib/api";
import { loanPath } from "../lib/paths";
import { useSession, useUnauthorizedRedirect } from "../lib/session";
import { Alert } from "../components/Alert";
import { AvailabilityBadge } from "../components/AvailabilityBadge";
import { BackButton } from "../components/BackButton";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Loading } from "../components/Loading";
import { Pagination, usePagination } from "../components/Pagination";
import { CatalogStatusBadge } from "../components/StatusBadge";
import { Table, Th } from "../components/Table";

function MetricBox({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="rounded-card border border-border bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-primary">{value}</p>
      {note ? <p className="mt-1 text-xs text-text-muted">{note}</p> : null}
    </div>
  );
}

/**
 * Sprint 3 F-09 Custodian Inventory & Overdue Report Page.
 */
export function ReportsPage() {
  const { user } = useSession();
  const onUnauthorized = useUnauthorizedRedirect();

  const [report, setReport] = useState<InventoryReportSummary | null>(null);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);
  const [category, setCategory] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filterError, setFilterError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<ReportFilter>({});
  const overduePagination = usePagination(report?.overdue_loans ?? [], 10);
  const itemsPagination = usePagination(report?.items ?? [], 10);

  const load = useCallback(async (filter: ReportFilter = {}) => {
    setError(null);
    try {
      const res = await api.getReportSummary(filter);
      setReport(res.data);
    } catch (cause) {
      if (onUnauthorized(cause)) return;
      setError({
        message: "Could not load inventory report right now.",
        requestId: cause instanceof ApiError ? cause.requestId : undefined,
      });
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (user?.role === "CUSTODIAN") {
      void load();
    }
  }, [load, user?.role]);

  if (user?.role !== "CUSTODIAN") {
    return (
      <div className="space-y-4">
        <BackButton to="/catalog" label="Back to catalog" />
        <Alert tone="danger">Only Custodian accounts can view inventory reports.</Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <BackButton to="/catalog" label="Back to catalog" />
        <div className="flex flex-wrap gap-2">
          {report ? (
            <>
              <a
                className="inline-flex items-center justify-center gap-2 rounded-control border border-border bg-white px-4 py-2 text-sm font-medium text-text hover:bg-white/50"
                href={api.getReportExportUrl(activeFilter)}
                download
              >
                Export CSV
              </a>
              <Button variant="secondary" onClick={() => window.print()}>
                <Printer aria-hidden="true" className="h-4 w-4" />
                <span>Print report</span>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div>
        <h1 className="text-xl font-semibold text-text">Inventory &amp; Loan Report</h1>
        {report ? (
          <p className="mt-0.5 text-sm text-text-muted">
            Business date: {report.business_date} (Asia/Bangkok) · Generated{" "}
            {new Date(report.generated_at).toLocaleString("en-GB", { timeZone: "Asia/Bangkok" })}
          </p>
        ) : null}
      </div>

      {error ? (
        <div className="space-y-4">
          <Alert tone="danger" requestId={error.requestId}>
            {error.message}
          </Alert>
          <Button variant="secondary" onClick={() => void load(activeFilter)}>
            Retry
          </Button>
        </div>
      ) : !report ? (
        <Loading label="Generating inventory report…" />
      ) : (
        <div className="space-y-6">
          <Card title="Report filters" className="no-print">
            <form
              className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto_auto]"
              onSubmit={(event) => {
                event.preventDefault();
                if (from && to && from > to) {
                  setFilterError("From date must not be after to date.");
                  return;
                }
                setFilterError(null);
                const next = { category: category || undefined, from: from || undefined, to: to || undefined };
                setActiveFilter(next);
                void load(next);
              }}
            >
              <label className="text-sm text-text">
                Category
                <select className="mt-1 w-full rounded border border-border px-3 py-2" value={category} onChange={(event) => setCategory(event.target.value)}>
                  <option value="">All categories</option>
                  {report.categories.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="text-sm text-text">
                From
                <input className="mt-1 w-full rounded border border-border px-3 py-2" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
              </label>
              <label className="text-sm text-text">
                To
                <input className="mt-1 w-full rounded border border-border px-3 py-2" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
              </label>
              <Button type="submit" variant="primary">Apply filters</Button>
              <Button type="button" variant="secondary" onClick={() => {
                setCategory("");
                setFrom("");
                setTo("");
                setFilterError(null);
                setActiveFilter({});
                void load({});
              }}>Reset</Button>
            </form>
            {filterError ? <Alert tone="danger">{filterError}</Alert> : null}
          </Card>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricBox
              label="Total catalog items"
              value={report.inventory.total_items}
              note={`${report.inventory.active_items} active · ${report.inventory.retired_items} retired`}
            />
            <MetricBox
              label="Total units"
              value={report.inventory.total_units}
              note={`${report.inventory.available_units} available · ${report.inventory.held_units} held`}
            />
            <MetricBox
              label="Pending / Approved requests"
              value={report.requests.pending_count + report.requests.approved_count}
              note={`${report.requests.pending_count} pending · ${report.requests.approved_count} approved · ${report.requests.expired_count} expired`}
            />
            <MetricBox
              label="Overdue loans"
              value={report.loans.overdue_count}
              note={`${report.loans.active_count} active · ${report.loans.return_pending_count} return pending`}
            />
          </div>

          <Card title="Overdue loans">
            {report.overdue_loans.length === 0 ? (
              <p className="text-sm text-text-muted">No overdue loans as of {report.business_date}.</p>
            ) : (
              <div className="space-y-3">
                <Table
                  header={
                    <tr>
                      <Th className="w-[22%]">Borrower</Th>
                      <Th className="w-[34%]">Equipment</Th>
                      <Th className="w-[10%]">Qty</Th>
                      <Th className="w-[18%]">Due date</Th>
                      <Th className="w-[16%]">Days overdue</Th>
                    </tr>
                  }
                >
                  {overduePagination.pageItems.map((ov) => (
                    <tr key={ov.loan_id}>
                      <td className="truncate px-4 py-3 font-medium text-text">{ov.borrower_username}</td>
                      <td className="truncate px-4 py-3">
                        <Link to={loanPath(ov.loan_id)} className="text-primary hover:underline">
                          {ov.equipment_name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-text">{ov.quantity_borrowed}</td>
                      <td className="px-4 py-3 tabular-nums text-text">{ov.due_on}</td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-danger">{ov.days_overdue}</td>
                    </tr>
                  ))}
                </Table>
                <Pagination
                  page={overduePagination.page}
                  pageSize={overduePagination.pageSize}
                  totalItems={overduePagination.totalItems}
                  totalPages={overduePagination.totalPages}
                  onPageChange={overduePagination.setPage}
                  onPageSizeChange={overduePagination.setPageSize}
                />
              </div>
            )}
          </Card>

          <Card title="Catalog stock breakdown">
            <div className="space-y-3">
              <Table
                header={
                  <tr>
                    <Th className="w-[32%]">Equipment</Th>
                    <Th className="w-[20%]">Category</Th>
                    <Th className="w-[14%]">Status</Th>
                    <Th className="w-[16%]">Available / Total</Th>
                    <Th className="w-[18%]">Availability</Th>
                  </tr>
                }
              >
                {itemsPagination.pageItems.map((eq) => (
                  <tr key={eq.id}>
                    <td className="truncate px-4 py-3 font-medium text-text">{eq.name}</td>
                    <td className="truncate px-4 py-3 text-text-muted">{eq.category}</td>
                    <td className="px-4 py-3">
                      <CatalogStatusBadge status={eq.catalog_status ?? "ACTIVE"} />
                    </td>
                    <td className="px-4 py-3 tabular-nums text-text">
                      {eq.quantity_available} / {eq.quantity_total}
                    </td>
                    <td className="px-4 py-3">
                      <AvailabilityBadge availability={eq.availability} />
                    </td>
                  </tr>
                ))}
              </Table>
              <Pagination
                page={itemsPagination.page}
                pageSize={itemsPagination.pageSize}
                totalItems={itemsPagination.totalItems}
                totalPages={itemsPagination.totalPages}
                onPageChange={itemsPagination.setPage}
                onPageSizeChange={itemsPagination.setPageSize}
              />
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
