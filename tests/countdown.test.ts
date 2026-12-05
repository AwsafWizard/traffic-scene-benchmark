import { describe, expect, it } from "vitest";
import { formatSpan } from "../src/app/ui/Countdown";

describe("countdown format", () => {
  it("shows days, then hours, minutes and seconds", () => {
    expect(formatSpan(((3 * 24 + 4) * 3600 + 12 * 60 + 9) * 1000)).toBe("3d 04:12:09");
    expect(formatSpan(59_000)).toBe("00:00:59");
    expect(formatSpan(0)).toBe("00:00:00");
  });
  it("counts below zero once the deadline has passed", () => {
    expect(formatSpan(-((24 + 2) * 3600) * 1000)).toBe("-1d 02:00:00");
    expect(formatSpan(-1500)).toBe("-00:00:01");
  });
});
