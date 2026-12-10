# F-09 AC-F09-04 TDD Evidence — RED → GREEN

> **Issue:** [#124](https://github.com/Peepipat-Suesoongnuen/PEW-DIY/issues/124) · **Test:** `TEST-F09-04` · **Behavior:** retrying a failed filtered report keeps the applied category/date filter for both the summary request and CSV link.

This record captures a new, reproducible TDD cycle for the AC-F09-04 retry/filter consistency regression. It does not reconstruct or claim an unrecorded historical RED run for the original CSV implementation.

## RED — `3f79aaa`

Added a regression test that submits `category=Electronics`, `from=2026-11-01`, and `to=2026-11-30`, fails the first filtered request, and asserts Retry sends the same filter again.

Command (from `client`):

```text
npm test -- src/test/notifications-reports.test.tsx -t 'preserves the applied filters when retrying the report'
```

Actual result:

```text
Test Files  1 failed (1)
     Tests  1 failed | 6 skipped (7)
AssertionError: expected 1 to be 2
```

The assertion counted filtered summary requests: after Retry, the count remained `1`, proving the existing handler called `load()` without the active filter.

## GREEN — `d0f49fc`

Changed Retry to call `load(activeFilter)`. The same test command then produced:

```text
Test Files  1 passed (1)
     Tests  1 passed | 6 skipped (7)
```

## Regression verification

After the fix:

| Command | Result |
|---|---|
| `npm --prefix client test -- src/test/notifications-reports.test.tsx` | Passed — 1 file, 7 tests |
| `npm --prefix client run typecheck` | Passed — `tsc --noEmit` exited 0 |

`npm test -- server/tests/reporting-export.test.ts server/tests/reporting-filter.test.ts` was also attempted. The three tests in `reporting-filter.test.ts` passed, but the export suite could not initialize its PostgreSQL test context in this environment (`SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string`). That setup failure is not counted as RED or GREEN evidence.
