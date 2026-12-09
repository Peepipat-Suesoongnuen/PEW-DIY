# Feature Inventory (Part B)

> **Project:** PEW-DIY — D.I.Y. Room Equipment Borrowing System
> **Deliverable:** D1-02 Part B / Deliverable 2 Part D — Feature Inventory | **Issue:** [D1-02]
> **Status:** Deliverable 2 reconciled candidate (rev 4 - 2026-12-10) | **Language:** English (team decision A-07)
> **Source of truth:** `docs/srs.md` (rev 9). This document references requirement IDs and does not restate requirement text.
> **Reference:** `project_deliverable_1_v1.pdf` Sec. 3.2, `project_deliverable_2_v1.pdf` Sec. 3.4 | **Companion document:** `docs/traceability.md` (rev 6)
> ID conventions: `F-xx` features and named system responsibilities · `SN-xx` stakeholder needs (defined in this document only)

---

## 1. Stakeholder Needs → Feature Map

Stakeholder needs derived from the SRS §1.1 problem statement.

| ID | Stakeholder need | Addressed by |
|---|---|---|
| SN-01 | Know which equipment is available before borrowing | F-02, F-03, F-09 |
| SN-02 | Borrow equipment through a simple request → checkout process | F-04, F-05 |
| SN-03 | Know who currently holds each item and when it is due | F-05, F-08 |
| SN-04 | Notice overdue items | F-07 |
| SN-05 | Reliable, durable inventory and loan records | F-10 (verifying F-02–F-06) |
| SN-06 | Student data stays private; inventory control stays staff-only | F-01 |

## 2. Feature Inventory

| ID | Feature / responsibility | Description | Sprint | Related FR | Related BR | Related NFR | Dependencies | Tracked by |
|---|---|---|---|---|---|---|---|---|
| F-01 | Authentication and Role-Based Access Control | Login / logout / current-user identity; two roles (Borrower, Custodian) enforced server-side; ownership checks; salted-hash credentials | Sprint 1 | FR-01–FR-05 | BR-04, BR-05, BR-06, BR-10 | NFR-01, NFR-02, NFR-03 | — (foundation) | [D1-06.1] |
| F-02 | Equipment Catalog (seed and read) | Catalog items (name, description, category, total quantity); reproducible synthetic seed data; list/detail views for both roles | Sprint 1 | FR-06, FR-08 | N/A | NFR-07 (verified on S3 candidate), NFR-08 (part) | F-01 | [D1-06.2] |
| F-03 | Equipment Availability | Compute and display Available Quantity (`Total − held`, never below zero); availability data used by request/checkout gates | Sprint 1 | FR-07 | BR-02\*, BR-03\* | NFR-05\* | F-02 | [D1-06.3] |
| F-04 | Borrowing Request | Borrower submits single or multi-item bundle request (with purpose and 1–14 day duration in S2) and views/cancels own requests; custodian views/approves/rejects requests (S2) | Sprint 1 / Sprint 2 (`A-11` approval, bundles, cancel) | FR-11, FR-12, FR-13 | BR-01, BR-05, BR-12 | — | F-01, F-02, F-03 | [D1-06.4] / Sprint 2 |
| F-05 | Checkout and Active Loan | Custodian records checkout for approved request/bundle: creates persistent Active Loan(s) with due date (`checkout + requested_days`, 1–14 days, `BR-07` rev) and updates availability atomically; borrower views own active loans and printable slip (S2) | Sprint 1 / Sprint 2 (approval gate, bundles, print slip) | FR-14, FR-15, FR-16 (active) | BR-02, BR-03, BR-07, BR-11 | NFR-04 (S1), NFR-05, NFR-06 (S1) | F-01, F-03, F-04 | [D1-06.5] / Sprint 2 |
| F-06 | Return | Borrower submits return notice on own active loan; Custodian confirms return to close Active Loan and restore availability atomically | Sprint 2 | FR-17 | BR-04, BR-09 | NFR-04 (S2), NFR-06 (S2) | F-05 | Sprint 2 contracts |
| F-07 | Overdue Status & Notifications | Compute overdue (`now > due_on` in `Asia/Bangkok`, no return), present overdue list to custodians, and provide dismissible/clearable in-app alerts (approval, rejection, due ≤ 2 days, overdue) | Sprint 2 | FR-19 | BR-08, BR-13 | — | F-05 | Sprint 2 contracts |
| F-08 | Catalog Management, Search, and Loan Views | Custodian creates/updates/retires items (with `image_url`) and adjusts quantities; catalog search/filter/sort; custodian views all loans; borrower full loan history; standardized UI tables & `BackButton` | Sprint 2 | FR-06 (`image_url`/`status`), FR-09, FR-10, FR-16 (history), FR-18, FR-21 | BR-06 | — | F-02, F-05 | Sprint 2 contracts |
| F-09 | Inventory Reporting | Inventory/loan/request/overdue summaries, category/date filters, and Custodian CSV export | Sprint 3 (`AC-F09-01..03` on `main`; `AC-F09-04` and `AC-F09-05` verified on `sprint/3-staging@94a33e0`; release promotion pending) | FR-20 | N/A | NFR-07 (passed on candidate) | F-06, F-07, F-08 | Sprint 3 contracts |
| F-10 | Integration and Verification *(named system responsibility)* | End-to-end integration of features; test automation; reproducible setup; persistence/durability verification | Sprint 1–3 | N/A | BR-11 (verify) | NFR-08, NFR-09 | F-01–F-09, F-11 | [D1-06.6] / D2 |
| F-11 | Request Lifecycle Extensions (A-11) | Custodian approval/rejection, borrower cancellation, multi-item bundles, flexible duration, and lifecycle extensions to F-04/F-05 | Sprint 2 | FR-11–FR-15 | BR-01, BR-02, BR-04, BR-05, BR-07, BR-12, BR-13 | N/A | F-04, F-05 | [Sprint 2 F-11 contract](sprints/sprint-2/f-11-approval-bundles-notifications.md) |

\* **BR-02/BR-03/NFR-05** are *enforced* at checkout (F-05) using availability data maintained by F-03 — mapped to both features (cross-cutting rule).

¹ **F-06–F-09** engineering contracts live under `docs/sprints/sprint-2/` and `docs/sprints/sprint-3/` as part of Deliverable 2.

## 3. Cross-Cutting Responsibilities

| Responsibility | Requirement basis | Where verified |
|---|---|---|
| Server-side authorization enforcement | FR-04/FR-05, BR-04/05/06, NFR-01/02 | F-01 + all Sprint 2/3 protected endpoints |
| Persistence and durability | BR-11, NFR-04 | F-10 coordinates; request/checkout (S1), approval/return/catalog/notifications (S2), redeployment (Lab 5/D2) |
| Transaction atomicity | NFR-06 | Checkout/Bundle create: F-04/F-05; Return/Qty adjust: F-06/F-08 (Sprint 2) |
| Credential protection | BR-10, NFR-03 | F-01 (Sprint 1) |
| Reproducible setup and test automation | NFR-08, NFR-09 | F-10 (Sprint 1 & Sprint 2 regression) |

## 4. Explicit Non-Features (from SRS §3.2)

Not part of the product — tracked here to prevent scope creep: real payment gateways and external messaging/APIs · self-registration, password recovery, email verification · Admin role / multiple roles per account · fine/penalty management · damage assessment / repair workflow · barcode/RFID scanning and IoT · native mobile application · future-date reservation.

## 5. Coverage Summary

| Requirement set | Count | Mapped to a feature/responsibility | Uncovered |
|---|---|---|---|
| Functional Requirements (FR-01–FR-21) | 21 | 21 | 0 |
| Business Rules (BR-01–BR-13) | 13 | 13 | 0 |
| Non-Functional Requirements (NFR-01–NFR-09) | 9 | 9 | 0 |

Detailed rows: see `docs/traceability.md`. No requirement is intentionally left uncovered.

## 6. Change Log

| Rev | Change | Basis |
|---|---|---|
| 1 | Initial feature inventory | `docs/srs.md` rev 2 (approved; merged to `sprint/1-staging`) |
| 2 — 2026-11-23 | Updated Sprint 2 scope per approved Deliverable 2 baseline: added `A-11` approval workflow, multi-item bundles, cancellation, 1–14 day duration, two-step return notice/confirm, item images, catalog sorting, in-app notifications (`BR-13`), printable loan slip, and updated `BR` count to 13 | `docs/srs.md` rev 6; Sprint 2 planning approval (2026-11-23) |
| 3 - 2026-11-28 | Reconciled Sprint 2 completion (`5f82a8e`) and initial Sprint 3 `F-09` summary delivery | `docs/srs.md` rev 8; Deliverable 2 Part D |
| 4 - 2026-12-10 | Added the contracted F-11 request-lifecycle extension and reconciled F-09 filters, CSV export, and NFR-07 as verified on candidate `sprint/3-staging@94a33e0`; production promotion remains pending | Candidate verification at `94a33e0e80bebcdd3680a1c1fe973d2dd49074df` |
