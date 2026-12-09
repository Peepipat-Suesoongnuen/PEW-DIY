import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SessionProvider } from "../lib/session";
import { NotificationMenu } from "../components/NotificationMenu";
import { LoansPage } from "../pages/LoansPage";
import { ReportsPage } from "../pages/ReportsPage";

const response = (status: number, data?: unknown) =>
  new Response(data === undefined ? null : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const notificationsFixture = [
  {
    id: "n-1",
    kind: "REQUEST_APPROVED",
    reference_id: "req-1",
    title: "Request approved",
    message: "Your request for Fluke 87V was approved.",
    created_at: "2026-11-23T10:00:00Z",
  },
  {
    id: "n-2",
    kind: "LOAN_OVERDUE",
    reference_id: "loan-1",
    title: "Loan overdue",
    message: "Oscilloscope was due on 2026-11-20 and is overdue.",
    created_at: "2026-11-23T11:00:00Z",
  },
];

afterEach(() => vi.unstubAllGlobals());

describe("F-07 NotificationMenu & LoansPage Overdue UI (TEST-F07-05)", () => {
  it("renders unread count badge, marks a single notification read, and clears all notifications", async () => {
    let active = [...notificationsFixture];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/auth/me") {
        return response(200, { data: { user: { id: "b1", username: "Alice", role: "BORROWER" } } });
      }
      if (path === "/api/notifications" && (!init?.method || init.method === "GET")) {
        return response(200, { data: active });
      }
      if (path === "/api/notifications/n-1/read" && init?.method === "POST") {
        active = active.filter((n) => n.id !== "n-1");
        return response(200, { data: { id: "n-1", read_at: "2026-11-23T12:00:00Z" } });
      }
      if (path === "/api/notifications" && init?.method === "DELETE") {
        active = [];
        return response(204);
      }
      throw new Error(`Unexpected fetch: ${path}`);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <MemoryRouter>
        <SessionProvider>
          <NotificationMenu />
        </SessionProvider>
      </MemoryRouter>,
    );

    const bell = await screen.findByRole("button", { name: "Notifications (2 unread)" });
    fireEvent.click(bell);
    expect(await screen.findByText("Request approved")).toBeInTheDocument();
    expect(screen.getByText("Loan overdue")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mark notification Request approved read" }));
    await waitFor(() => expect(screen.queryByText("Request approved")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Notifications (1 unread)" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Clear all/i }));
    await waitFor(() => expect(screen.getByText("No unread notifications.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("allows Custodian to filter Overdue loans and renders Overdue badge", async () => {
    const overdueLoan = {
      id: "loan-ov-1",
      request_id: "req-ov-1",
      bundle_id: null,
      borrower_id: "b1",
      borrower_username: "Alice",
      equipment_id: "eq-1",
      equipment_name: "Oscilloscope",
      quantity_borrowed: 1,
      requested_days: 7,
      checked_out_by: "c1",
      checked_out_by_username: "Staff",
      checkout_at: "2026-11-10T10:00:00Z",
      due_on: "2026-11-17",
      return_requested_at: null,
      return_requested_by: null,
      return_note: "",
      returned_at: null,
      returned_by: null,
      status: "ACTIVE" as const,
      overdue: true,
    };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") {
        return response(200, { data: { user: { id: "c1", username: "Staff", role: "CUSTODIAN" } } });
      }
      if (path === "/api/loans?scope=active") return response(200, { data: [] });
      if (path === "/api/loans?scope=overdue") return response(200, { data: [overdueLoan] });
      throw new Error(`Unexpected fetch: ${path}`);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <MemoryRouter initialEntries={["/loans"]}>
        <SessionProvider>
          <Routes>
            <Route path="/loans" element={<LoansPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    const overdueTab = await screen.findByRole("tab", { name: "Overdue" });
    fireEvent.click(overdueTab);
    expect((await screen.findAllByText("Oscilloscope")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Overdue").length).toBeGreaterThanOrEqual(2);
  });
});

describe("Sprint 3 F-09 ReportsPage (TEST-F09-02/03)", () => {
  it("renders Custodian inventory/loan KPIs and item breakdown on /reports", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") {
        return response(200, { data: { user: { id: "c1", username: "Staff", role: "CUSTODIAN" } } });
      }
      if (path === "/api/reports/summary") {
        return response(200, {
          data: {
            generated_at: "2026-11-26T10:00:00Z",
            business_date: "2026-11-26",
            inventory: {
              total_items: 2,
              active_items: 1,
              retired_items: 1,
              total_units: 6,
              held_units: 2,
              available_units: 4,
              unavailable_active_items: 0,
            },
            requests: {
              pending_count: 1,
              approved_count: 0,
              rejected_count: 0,
              cancelled_count: 0,
              checked_out_count: 1,
              expired_count: 2,
            },
            loans: {
              active_count: 1,
              return_pending_count: 0,
              returned_count: 0,
              overdue_count: 1,
            },
            items: [
              {
                id: "eq-1",
                name: "Fluke 87V",
                description: "",
                category: "Meters",
                quantity_total: 4,
                held_units: 2,
                quantity_available: 2,
                availability: "AVAILABLE",
                catalog_status: "ACTIVE",
              },
            ],
            overdue_loans: [
              {
                loan_id: "loan-1",
                equipment_id: "eq-1",
                equipment_name: "Fluke 87V",
                borrower_username: "Alice",
                quantity_borrowed: 2,
                due_on: "2026-11-24",
                days_overdue: 2,
              },
            ],
            categories: ["Meters", "Tools"],
            filters: {},
          },
        });
      }
      throw new Error(`Unexpected fetch: ${path}`);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <MemoryRouter initialEntries={["/reports"]}>
        <SessionProvider>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Inventory & Loan Report")).toBeInTheDocument();
    expect((await screen.findAllByText("Fluke 87V")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("2 / 4")).toBeInTheDocument();
  });

  it("denies Borrower access to /reports without calling /api/reports/summary", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/auth/me") {
        return response(200, { data: { user: { id: "b1", username: "Alice", role: "BORROWER" } } });
      }
      throw new Error(`Unexpected fetch: ${input}`);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <MemoryRouter initialEntries={["/reports"]}>
        <SessionProvider>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Only Custodian accounts can view inventory reports.")).toBeInTheDocument();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes("/api/reports"))).toBe(false);
  });

  it("paginates Overdue loans and Catalog stock breakdown independently on ReportsPage", async () => {
    const manyItems = Array.from({ length: 12 }, (_, idx) => ({
      id: `rep-eq-${idx + 1}`,
      name: `Report Item ${idx + 1}`,
      description: "",
      category: "Tools",
      quantity_total: 4,
      held_units: 1,
      quantity_available: 3,
      availability: "AVAILABLE",
      catalog_status: "ACTIVE",
    }));
    const manyOverdue = Array.from({ length: 11 }, (_, idx) => ({
      loan_id: `rep-loan-${idx + 1}`,
      equipment_id: `rep-eq-${idx + 1}`,
      equipment_name: `Overdue Gear ${idx + 1}`,
      borrower_username: "Alice",
      quantity_borrowed: 1,
      due_on: "2026-11-20",
      days_overdue: 2,
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path === "/api/auth/me") {
          return response(200, { data: { user: { id: "c1", username: "Staff", role: "CUSTODIAN" } } });
        }
        if (path === "/api/reports/summary") {
          return response(200, {
            data: {
              generated_at: "2026-11-26T10:00:00Z",
              business_date: "2026-11-26",
              inventory: {
                total_items: 12,
                active_items: 12,
                retired_items: 0,
                total_units: 48,
                held_units: 12,
                available_units: 36,
                unavailable_active_items: 0,
              },
              requests: { pending_count: 0, approved_count: 0, rejected_count: 0, cancelled_count: 0, checked_out_count: 11 },
              loans: { active_count: 11, return_pending_count: 0, returned_count: 0, overdue_count: 11 },
              items: manyItems,
              overdue_loans: manyOverdue,
              categories: ["Tools"],
              filters: {},
            },
          });
        }
        throw new Error(`Unexpected fetch: ${path}`);
      }),
    );

    render(
      <MemoryRouter initialEntries={["/reports"]}>
        <SessionProvider>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Showing 1–10 of 11")).toBeInTheDocument();
    expect(screen.getByText("Showing 1–10 of 12")).toBeInTheDocument();
    const nextButtons = screen.getAllByRole("button", { name: "Next page" });
    expect(nextButtons).toHaveLength(2);

    // Paging Overdue loans leaves Catalog stock breakdown on page 1
    fireEvent.click(nextButtons[0]!);
    expect(screen.getByText("Showing 11–11 of 11")).toBeInTheDocument();
    expect(screen.getByText("Overdue Gear 11")).toBeInTheDocument();
    expect(screen.getByText("Showing 1–10 of 12")).toBeInTheDocument();
    expect(screen.queryByText("Report Item 11")).not.toBeInTheDocument();
  });

  it("applies category/date filters, resets them, rejects inverted dates, and links to filtered CSV", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") {
        return response(200, { data: { user: { id: "c1", username: "Staff", role: "CUSTODIAN" } } });
      }
      if (path.startsWith("/api/reports/summary")) {
        return response(200, {
          data: {
            generated_at: "2026-11-26T10:00:00Z",
            business_date: "2026-11-26",
            inventory: {
              total_items: 1,
              active_items: 1,
              retired_items: 0,
              total_units: 4,
              held_units: 0,
              available_units: 4,
              unavailable_active_items: 0,
            },
            requests: { pending_count: 0, approved_count: 0, rejected_count: 0, cancelled_count: 0, checked_out_count: 0, expired_count: 0 },
            loans: { active_count: 0, return_pending_count: 0, returned_count: 0, overdue_count: 0 },
            items: [],
            overdue_loans: [],
            categories: ["Electronics", "Tools"],
            filters: {},
          },
        });
      }
      throw new Error(`Unexpected fetch: ${path}`);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <MemoryRouter initialEntries={["/reports"]}>
        <SessionProvider>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    const category = await screen.findByLabelText("Category");
    const from = screen.getByLabelText("From");
    const to = screen.getByLabelText("To");
    const exportLink = screen.getByRole("link", { name: "Export CSV" });
    expect(exportLink).toHaveAttribute("href", "/api/reports/export");
    expect(exportLink).toHaveAttribute("download");
    expect(screen.getByRole("heading", { name: "Report filters" }).closest("section")).toHaveClass("no-print");

    fireEvent.change(category, { target: { value: "Electronics" } });
    fireEvent.change(from, { target: { value: "2026-11-01" } });
    fireEvent.change(to, { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith(
        "/api/reports/summary?category=Electronics&from=2026-11-01&to=2026-11-30",
        expect.anything(),
      );
    });
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      "/api/reports/export?category=Electronics&from=2026-11-01&to=2026-11-30",
    );

    fireEvent.change(from, { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    expect(await screen.findByText("From date must not be after to date.")).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/reports/summary", expect.anything()));
    expect(category).toHaveValue("");
    expect(from).toHaveValue("");
    expect(to).toHaveValue("");
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute("href", "/api/reports/export");
  });

  it("preserves the applied filters when retrying the report (AC-F09-04)", async () => {
    const filteredPath = "/api/reports/summary?category=Electronics&from=2026-11-01&to=2026-11-30";
    const report = {
      generated_at: "2026-11-26T10:00:00Z",
      business_date: "2026-11-26",
      inventory: {
        total_items: 1,
        active_items: 1,
        retired_items: 0,
        total_units: 4,
        held_units: 0,
        available_units: 4,
        unavailable_active_items: 0,
      },
      requests: { pending_count: 0, approved_count: 0, rejected_count: 0, cancelled_count: 0, checked_out_count: 0, expired_count: 0 },
      loans: { active_count: 0, return_pending_count: 0, returned_count: 0, overdue_count: 0 },
      items: [],
      overdue_loans: [],
      categories: ["Electronics"],
      filters: {},
    };
    let filteredRequestCount = 0;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") {
        return response(200, { data: { user: { id: "c1", username: "Staff", role: "CUSTODIAN" } } });
      }
      if (path === "/api/reports/summary") return response(200, { data: report });
      if (path === filteredPath) {
        filteredRequestCount += 1;
        if (filteredRequestCount === 1) return response(500, { error: { code: "INTERNAL_ERROR", message: "Temporary failure" } });
        return response(200, { data: report });
      }
      throw new Error(`Unexpected fetch: ${path}`);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <MemoryRouter initialEntries={["/reports"]}>
        <SessionProvider>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    await screen.findByRole("link", { name: "Export CSV" });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Electronics" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));

    expect(await screen.findByText("Could not load inventory report right now.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(filteredRequestCount).toBe(2));
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      "/api/reports/export?category=Electronics&from=2026-11-01&to=2026-11-30",
    );
  });
});
