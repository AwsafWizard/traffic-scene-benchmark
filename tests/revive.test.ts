import { describe, expect, it } from "vitest";
import { revive } from "../src/server/revive";

describe("revive", () => {
  it("turns Postgres JSON timestamps back into Dates, at any depth", () => {
    const out = revive({ at: "2026-12-06T23:54:16.971+06:00", rows: [{ z: "2026-01-02T03:04:05Z" }] }) as {
      at: Date; rows: { z: Date }[];
    };
    expect(out.at).toBeInstanceOf(Date);
    expect(out.at.toISOString()).toBe("2026-12-06T17:54:16.971Z");
    expect(out.rows[0].z.toISOString()).toBe("2026-01-02T03:04:05.000Z");
  });

  it("leaves dates without a time, text, numbers, booleans and nulls alone", () => {
    expect(revive({ day: "2026-12-06", text: "Seen at 2026-12-06T10:00", n: 3, ok: true, none: null })).toEqual({
      day: "2026-12-06", text: "Seen at 2026-12-06T10:00", n: 3, ok: true, none: null,
    });
  });
});
