import { describe, expect, it } from "vitest";
import { formatDate, parseDisplayDate } from "./date.js";

describe("date formatting and parsing", () => {
  it("preserves the display and API date formats without timezone conversion", () => {
    expect(formatDate("2026-03-14")).toBe("14/03/2026");
    expect(parseDisplayDate("14/03/2026")).toBe("2026-03-14");
  });

  it.each(["31/02/2026", "3/14/2026", "14/03/"])(
    "rejects invalid or incomplete date input %s",
    (value) => {
      expect(parseDisplayDate(value)).toBeNull();
    },
  );
});
