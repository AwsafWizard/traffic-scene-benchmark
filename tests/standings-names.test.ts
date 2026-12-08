import { describe, expect, it } from "vitest";
import { standInNames } from "../src/app/standings/names";

const ids = Array.from({ length: 30 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);

describe("standInNames", () => {
  it("gives everyone a different name, the same each time for the same sprint", () => {
    const a = standInNames(ids, "sprint-1");
    expect(new Set(a.values()).size).toBe(ids.length);
    expect(standInNames([...ids].reverse(), "sprint-1")).toEqual(a);
  });

  it("changes the names from one sprint to the next", () => {
    const a = standInNames(ids, "sprint-1");
    const b = standInNames(ids, "sprint-2");
    expect(ids.filter((id) => a.get(id) === b.get(id)).length).toBeLessThan(ids.length / 2);
  });

  it("stays unique past the word list", () => {
    const many = Array.from({ length: 100 }, (_, i) => `user-${i}`);
    expect(new Set(standInNames(many, "s").values()).size).toBe(100);
  });
});
