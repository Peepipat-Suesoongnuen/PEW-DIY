import { describe, expect, it } from "vitest";
import { escapeCsvCell, validateReportFilter } from "../src/services/reporting";

describe("F-09 report filter and CSV cell contracts", () => {
  it("trims category and validates inclusive Bangkok calendar dates", () => {
    expect(validateReportFilter({ category: " Electronics ", from: "2026-12-01", to: "2026-12-31" })).toEqual({
      category: "Electronics",
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  it("rejects arrays, overlong categories, invalid dates, and inverted ranges", () => {
    expect(() => validateReportFilter({ category: ["Tools", "Electronics"] })).toThrow();
    expect(() => validateReportFilter({ category: "x".repeat(61) })).toThrow();
    expect(() => validateReportFilter({ from: "2026-02-30" })).toThrow();
    expect(() => validateReportFilter({ to: "2026-13-45" })).toThrow();
    expect(() => validateReportFilter({ from: "abc" })).toThrow();
    expect(() => validateReportFilter({ from: "2026-12-31", to: "2026-12-01" })).toThrow();
  });

  it("defends CSV formula cells and quotes internal quotes", () => {
    expect(escapeCsvCell('=SUM(A1), "Meter"')).toBe("\"'=SUM(A1), \"\"Meter\"\"\"");
    expect(escapeCsvCell("+42")).toBe("\"'+42\"");
    expect(escapeCsvCell("@cmd")).toBe("\"'@cmd\"");
    expect(escapeCsvCell("\tvalue")).toBe("\"'\tvalue\"");
    expect(escapeCsvCell("\rvalue")).toBe("\"'\rvalue\"");
  });
});
