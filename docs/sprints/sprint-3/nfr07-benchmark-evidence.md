# NFR-07 Benchmark Evidence — AC-F09-05 / TEST-F09-05

> **Issue:** [#125](https://github.com/Peepipat-Suesoongnuen/PEW-DIY/issues/125) · **Initial branch:** `perf/s3-nfr07-latency-benchmark` · **Staging candidate rerun:** `sprint/3-staging@94a33e0e80bebcdd3680a1c1fe973d2dd49074df` · **Run dates:** 2026-12-09 and 2026-12-10

## Environment and Method

| Item | Value |
|---|---|
| Command | `npm run benchmark:nfr07` |
| Node.js | `v24.14.0` |
| PostgreSQL | `18.4` |
| OS | `Windows_NT 10.0.19045 (Windows 10 Pro)` |
| Database | Disposable local PostgreSQL cluster, loopback-only (`127.0.0.1`), UTF-8 |

The `.env` database URLs on this machine do not have a password and are rejected by PostgreSQL SCRAM authentication. To avoid touching either project database, the benchmark was run against a temporary local PostgreSQL 18.4 cluster, with `TEST_DATABASE_URL` set for that process only. The temporary cluster was stopped and removed after verification.

The script creates a unique temporary schema and applies migrations 001–004 there. The benchmark pool sets `search_path` to that schema on every connection and verifies three separate connections before migrating; all exclude `public`. It seeds 100 equipment items across five categories, 25 requests in mixed states, and 15 linked loans (five overdue). Each endpoint receives two unmeasured warm-ups followed by 20 sequential timed HTTP requests. Timing includes reading and parsing the JSON response body. Every response is checked for HTTP 200 and the expected 100-item result. Percentiles use nearest-rank; p95 is sorted index 18 (zero-based). The target is `p95 <= 2000 ms`.

## Captured Benchmark Output

```text
> pew-diy@1.0.0 benchmark:nfr07
> node --import tsx scripts/benchmark-nfr07.mjs

Node: v24.14.0
PostgreSQL: 18.4
OS: Windows_NT 10.0.19045 (Windows 10 Pro)
Dataset: 100 equipment across 5 categories, 25 requests, 15 loans, 5 overdue loans
Requests: 15 approved/fulfilled, 3 pending, 4 rejected, 3 cancelled
┌─────────┬────────────────────────────┬────────┬────────┬────────┬────────┬───────────┐
│ (index) │ endpoint                   │ min_ms │ p50_ms │ p95_ms │ max_ms │ target_ms │
├─────────┼────────────────────────────┼────────┼────────┼────────┼────────┼───────────┤
│ 0       │ 'GET /api/equipment'       │ '4.47' │ '5.62' │ '7.47' │ '9.32' │ 2000      │
│ 1       │ 'GET /api/reports/summary' │ '6.02' │ '6.89' │ '7.51' │ '8.77' │ 2000      │
└─────────┴────────────────────────────┴────────┴────────┴────────┴────────┴───────────┘
Temporary schema cleanup: PASS (to_regnamespace = null)
Public schema row counts: unchanged (0 tables)
RESULT PASS
```

## Clean-Clone Configuration Regression Check

On 2026-12-09, the benchmark was also run from an empty working directory without a `.env` file. Only `TEST_DATABASE_URL` was set; `DATABASE_URL`, `PORT`, `APP_ORIGIN`, `SESSION_COOKIE_NAME`, `SESSION_IDLE_MINUTES`, and `SESSION_ABSOLUTE_MINUTES` were unset. The benchmark-scoped HTTP defaults allowed the authenticated probes to pass:

| Endpoint | p95 | Target |
|---|---:|---:|
| `GET /api/equipment` | 9.37 ms | 2,000 ms |
| `GET /api/reports/summary` | 8.41 ms | 2,000 ms |

Temporary schema cleanup passed and public-schema row counts were unchanged (0 tables).

## Regression Suite

`npm run test` also passed against a disposable local PostgreSQL cluster:

```text
Test Files  21 passed | 1 skipped (22)
     Tests  303 passed | 2 skipped (305)
```

`npm run build` and `npm --prefix client run typecheck` also passed. No database URL, password, session cookie, or other credential is recorded in this evidence.

## Staging Candidate Rerun

On 2026-12-10, the benchmark was rerun against the exact `sprint/3-staging` candidate commit `94a33e0e80bebcdd3680a1c1fe973d2dd49074df`, using a new disposable PostgreSQL 18.4 cluster bound to loopback. `TEST_DATABASE_URL` was supplied to the benchmark process only. The script used the same 100-equipment dataset, two warm-ups, 20 timed requests per endpoint, and `p95 <= 2000 ms` threshold described above.

```text
Node: v24.14.0
PostgreSQL: 18.4
OS: Windows_NT 10.0.19045 (Windows 10 Pro)
Dataset: 100 equipment across 5 categories, 25 requests, 15 loans, 5 overdue loans
Requests: 15 approved/fulfilled, 3 pending, 4 rejected, 3 cancelled
┌─────────┬────────────────────────────┬────────┬────────┬────────┬────────┬───────────┐
│ (index) │ endpoint                   │ min_ms │ p50_ms │ p95_ms │ max_ms │ target_ms │
├─────────┼────────────────────────────┼────────┼────────┼────────┼────────┼───────────┤
│ 0       │ 'GET /api/equipment'       │ '4.50' │ '5.53' │ '7.77' │ '8.25' │ 2000      │
│ 1       │ 'GET /api/reports/summary' │ '6.47' │ '7.64' │ '9.16' │ '9.21' │ 2000      │
└─────────┴────────────────────────────┴────────┴────────┴────────┴────────┴───────────┘
Temporary schema cleanup: PASS (to_regnamespace = null)
Public schema row counts: unchanged (7 tables)
RESULT PASS
```

Candidate regression commands and results:

| Command | Result |
|---|---|
| `npm test -- server/tests/reporting-export.test.ts server/tests/reporting-filter.test.ts server/tests/loan.test.ts` | Passed: 3 files, 17 tests |
| `npm --prefix client test -- src/test/loan.test.tsx src/test/notifications-reports.test.tsx` | Passed: 2 files, 27 tests |
| `npm run test` | Passed: 21 files, 303 tests; 1 file and 2 tests skipped |
| `npm --prefix client test` | Passed: 9 files, 98 tests |
| `npm run build` | Passed |
| `npm run build:client` | Passed |
| `npm --prefix client run typecheck` | Passed |

These are local candidate checks, not a GitHub Actions run, deployment, or partner UAT result. The disposable cluster was stopped after verification.
