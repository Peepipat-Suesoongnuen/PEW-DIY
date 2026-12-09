# F-09 — Inventory Reporting (Sprint 3 Contract & Deliverable 2 Progress)

> **Contract:** Sprint 3 · Feature `F-09`  
> **Revision:** 6 - 2026-12-10 · **Status:** `AC-F09-04` and `AC-F09-05` are implemented and verified on `sprint/3-staging` at `94a33e0e80bebcdd3680a1c1fe973d2dd49074df`. Promotion to `main` and external Lab 6 partner UAT remain pending.

---

## 1. Requirement Links & Boundaries

| Item | Basis |
|---|---|
| Functional Requirements | [SRS](../../srs.md) `FR-20` (inventory totals & availability, loans by status, overdue summary) |
| Non-Functional Requirements | `NFR-01`, `NFR-02`, `NFR-07` (catalog/report list ≤ 100 items, p95 ≤ 2 s) |
| Dependencies | `F-01`, `F-02`, `F-03`, `F-05`, `F-06`, `F-07`, `F-08` |

**No-change layers:** Read-only reporting; no separate reporting DB or ETL pipeline (`docs/system-sds.md` §3.4).

---

## 2. Feature SDS & Workflow

1. **Inventory & Loan Summary (`GET /api/reports/summary` — Target: Issue [#99](https://github.com/Peepipat-Suesoongnuen/PEW-DIY/issues/99)):**
   - `CUSTODIAN` only (`401` anonymous, `403` Borrower).
   - Queries live persisted tables in read-consistent aggregates:
     - `inventory`: `total_items`, `active_items`, `retired_items`, `total_units`, `held_units`, `available_units`, `unavailable_active_items`
     - `loans`: `active_count`, `return_pending_count`, `returned_count`, `overdue_count` (derived in `APP_TIMEZONE=Asia/Bangkok`)
     - `requests`: `pending_count`, `approved_count`, `rejected_count`, `cancelled_count`, `checked_out_count`, `expired_count` (derived against the same service clock `now >= expires_at`)
     - `items`: per-item breakdown (`id`, `name`, `category`, `catalog_status`, `quantity_total`, `held_units`, `quantity_available`, `availability`)
     - `overdue_loans`: list of overdue loan summaries (`loan_id`, `equipment_name`, `borrower_username`, `quantity_borrowed`, `due_on`, `days_overdue`)
2. **Custodian Reports Page (`/reports` — Target: Issue [#100](https://github.com/Peepipat-Suesoongnuen/PEW-DIY/issues/100)):**
   - Accessible from Custodian nav (`Reports`); displays KPI summary cards, item availability table, and overdue summary list.
3. **Sprint 3 candidate verification (2026-12-10):**
   - `AC-F09-04` API, UI, filter, CSV, and authorization tests pass on `sprint/3-staging` at `94a33e0e80bebcdd3680a1c1fe973d2dd49074df`.
   - `AC-F09-05` passes on the same candidate: equipment p95 `7.77 ms`; report-summary p95 `9.16 ms`, against the `2000 ms` target.
   - Candidate verification is not a production release or partner UAT sign-off. Promotion and the external Lab 6 gate remain outstanding.

---

## 3. Acceptance Criteria (AC-F09) & Current Deliverable 2 Status

| AC ID | Observable Acceptance Outcome | Current Repo Status |
|---|---|---|
| **AC-F09-01** | Custodian calling `GET /api/reports/summary` receives `200` with accurate live aggregates matching persisted `equipment`, `borrowing_requests`, and `loans` (including `overdue_count` in `Asia/Bangkok` and `expired_count`). | **Implemented & Verified** (`#106`/`PR #112` `9e8a5e3`, `PR #120` `7dbf137` → `main` `5f82a8e`) |
| **AC-F09-02** | Anonymous caller receives `401`; Borrower calling `GET /api/reports/summary` (or navigating to `/reports`) receives `403 FORBIDDEN` without inventory/loan summary leaks. | **Implemented & Verified** (`#106`/`PR #112` `9e8a5e3` → `main` `5f82a8e`) |
| **AC-F09-03** | Custodian `/reports` UI renders inventory/loan/overdue/expired summary cards and per-item availability table accurately after checkout/return mutations. | **Implemented & Verified** (`#106`/`PR #112` `9e8a5e3`, `PR #120` `7dbf137` → `main` `5f82a8e`) |
| **AC-F09-04** | Category/date-range report filter and CSV export (read-only) work accurately for Custodians and reject Borrowers (`403`). | **Implemented & Verified** on candidate `sprint/3-staging@94a33e0e80bebcdd3680a1c1fe973d2dd49074df`; API, filter, and UI tests passed |
| **AC-F09-05** | `NFR-07` baseline timing benchmark: `GET /api/equipment` and `GET /api/reports/summary` with 100 seeded items complete at `p95 <= 2000 ms` locally. | **Implemented & Verified** on candidate `sprint/3-staging@94a33e0e80bebcdd3680a1c1fe973d2dd49074df`; p95 `7.77 ms` / `9.16 ms` |

---

## 4. Software Test Specification (STS)

| Test ID | AC | Level | Preconditions / Input | Action & Expected Result | Current Repo Status |
|---|---|---|---|---|---|
| **TEST-F09-01** | AC-F09-01 | API/DB integration | Seeded active/retired items, pending/approved/expired requests, active/overdue/returned loans; `C-A` | `GET /api/reports/summary` → `200`, all inventory/loan/request/overdue/expired counts match SQL ground truth | **Passed** (`server/tests/sprint2-integration.test.ts` on `5f82a8e`) |
| **TEST-F09-02** | AC-F09-02 | API/DB integration | Valid `B-A` session and anonymous client | Anonymous → `401`; `B-A` → `403 FORBIDDEN` with zero summary data | **Passed** (`server/tests/sprint2-integration.test.ts` on `5f82a8e`) |
| **TEST-F09-03** | AC-F09-03 | UI/E2E | `C-A` browser after checkout/return; `B-A` browser | `C-A` opens `/reports` and verifies counts match DB; `B-A` sees access denied | **Passed** (`client/src/test/notifications-reports.test.tsx`, `e2e/specs/sprint2-journey.spec.ts` on `5f82a8e`) |
| **TEST-F09-04** | AC-F09-04 | API/DB + UI | Category/date filters and CSV export; authorization checks | Filtered totals and CSV rows match; unauthorized roles are denied | **Passed on candidate `94a33e0`** (`server/tests/reporting-export.test.ts`, `server/tests/reporting-filter.test.ts`, `client/src/test/notifications-reports.test.tsx`; see [candidate verification evidence](nfr07-benchmark-evidence.md#staging-candidate-rerun)) |
| **TEST-F09-05** | AC-F09-05 | Performance check | 100 synthetic catalog items + active loans | Measure 20 repeated requests; `p95 <= 2000 ms` | **Passed on candidate `94a33e0`** (`npm run benchmark:nfr07`; equipment `7.77 ms`, summary `9.16 ms`; [benchmark evidence](nfr07-benchmark-evidence.md)) |

---

## 5. AC-F09-04 Filter and CSV Contract

The Custodian report filter is shared by `GET /api/reports/summary` and `GET /api/reports/export`.

| Query parameter | Validation | Behavior |
|---|---|---|
| `category` | Optional string, trimmed, at most 60 characters; arrays and longer values return `400 VALIDATION_ERROR` | Case-insensitive exact match against `equipment.category`. |
| `from` | Optional valid `YYYY-MM-DD` calendar date in `Asia/Bangkok` | Inclusive lower bound on request `created_at` and loan `checkout_at`. |
| `to` | Optional valid `YYYY-MM-DD` calendar date in `Asia/Bangkok` | Inclusive upper bound on request `created_at` and loan `checkout_at`. |
| `from` + `to` | `from` must not be after `to` | An inverted range returns `400 VALIDATION_ERROR`. |

Both endpoints return the standard JSON error envelope for invalid filters. Summary filtering applies category to inventory, request aggregates, and loans; date range applies to request/loan aggregates. The `categories` list remains distinct and sorted regardless of the active category filter.

`GET /api/reports/export` is Custodian-only. Anonymous requests return `401 UNAUTHENTICATED`; Borrowers receive `403 FORBIDDEN`. Denials and validation errors must be JSON and must not contain CSV bytes. A successful response uses:

- `Content-Type: text/csv; charset=utf-8`
- `Content-Disposition: attachment; filename="pewdiy-inventory-report-<business_date>.csv"` where `business_date` is the report's `Asia/Bangkok` date
- `Cache-Control: no-store`

The CSV uses RFC 4180 quoting and CRLF record separators. Its exact header is:

```text
section,id,name,category,status,quantity_total,held_units,quantity_available,availability,borrower_username,due_on,days_overdue
```

Rows are filtered `INVENTORY` records followed by filtered `OVERDUE_LOAN` records. Every cell is quoted and any value beginning with `=`, `+`, `-`, `@`, tab, or carriage return is prefixed with an apostrophe before quoting; embedded double quotes are doubled.

---

## 6. Definition of Done & Revision History
- `AC-F09-01..03` + `expired_count` (`TEST-F09-01..03`) are verified on `main` `5f82a8e`. `AC-F09-04` and `AC-F09-05` are implemented and verified on candidate `sprint/3-staging@94a33e0e80bebcdd3680a1c1fe973d2dd49074df`; they are not yet promoted to `main`.
- `TEST-F09-04` passed in the targeted API/DB and UI regression runs. `TEST-F09-05` passed using a disposable local PostgreSQL 18.4 cluster: equipment p95 `7.77 ms`, report-summary p95 `9.16 ms`, both below `2000 ms`. Temporary schema cleanup passed and public-schema row counts were unchanged. See [NFR-07 benchmark evidence](nfr07-benchmark-evidence.md).
- **Rev 1–2 (2026-11-23):** Initial Sprint 3 contract created during Sprint 2 per `project_deliverable_2_v1.pdf` §3.3; status marked Contracted/Planned pending Issues #99/#100.
- **Rev 3 (2026-11-28):** Updated status to reflect implemented & verified `AC-F09-01..03` (`#106`/`PR #112` `9e8a5e3` + `PR #120` `7dbf137` → `main` `5f82a8e`) while keeping `AC-F09-04` and `AC-F09-05` explicitly `Planned — Not Executed`.
- **Rev 4 (2026-12-09):** Recorded the `AC-F09-04` CSV/filter implementation integrated on `sprint/3-staging` via PR #129; route/UAT verification remained in progress.
- **Rev 5 (2026-12-09):** Recorded the isolated-schema `AC-F09-05` benchmark run, its timing results, and cleanup/public-schema checks.
- **Rev 6 (2026-12-10):** Recorded targeted `AC-F09-04` verification and a benchmark rerun on the exact staging candidate; kept production promotion and Lab 6 partner UAT as separate outstanding gates.
