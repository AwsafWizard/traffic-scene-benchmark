import { describe, expect, it } from "vitest";
import { activeNav, ADMIN_NAV, ANNOTATOR_NAV, GROUNDER_NAV } from "../src/app/ui/nav";

function labels(nav: Parameters<typeof activeNav>[0], path: string) {
  const { item, sub } = activeNav(nav, path);
  return [item?.label ?? null, sub?.label ?? null];
}

describe("admin nav", () => {
  it("puts every admin page under one top tab", () => {
    expect(labels(ADMIN_NAV, "/admin")).toEqual(["Sprints", null]);
    expect(labels(ADMIN_NAV, "/admin/sprints")).toEqual(["Sprints", null]);
    expect(labels(ADMIN_NAV, "/admin/sprints/2")).toEqual(["Sprints", null]);
    expect(labels(ADMIN_NAV, "/admin/sprints/2/grounding")).toEqual(["Sprints", null]);
    expect(labels(ADMIN_NAV, "/standings")).toEqual(["Sprints", null]);
    expect(labels(ADMIN_NAV, "/standings/a87f6b855e9d")).toEqual(["Sprints", null]);
    expect(labels(ADMIN_NAV, "/admin/questions/9e3e")).toEqual(["Questions", "All questions"]);
    expect(labels(ADMIN_NAV, "/admin/export")).toEqual(["Questions", "Export"]);
    expect(labels(ADMIN_NAV, "/admin/benchmark")).toEqual(["Results", "Benchmark"]);
    expect(labels(ADMIN_NAV, "/admin/baseline")).toEqual(["Results", "Human baseline"]);
    expect(labels(ADMIN_NAV, "/admin/models")).toEqual(["Results", "Models"]);
    expect(labels(ADMIN_NAV, "/admin/images")).toEqual(["Questions", "Images"]);
    expect(labels(ADMIN_NAV, "/admin/annotators/cd9c")).toEqual(["People", null]);
    expect(labels(ADMIN_NAV, "/admin/taxonomy")).toEqual(["Settings", "Taxonomy"]);
    expect(labels(ADMIN_NAV, "/admin/account")).toEqual(["Settings", "Account"]);
  });

  it("lets the most specific link win", () => {
    expect(labels(ADMIN_NAV, "/admin/benchmark/answers")).toEqual(["Results", "Answers"]);
    expect(labels(ADMIN_NAV, "/admin/models/check")).toEqual(["Sprints", null]);
  });

  it("doesn't match a mere name prefix", () => {
    expect(labels(ADMIN_NAV, "/admin/questionsx")).toEqual([null, null]);
  });
});

describe("annotator nav", () => {
  it("groups their own questions and progress under My work", () => {
    expect(labels(ANNOTATOR_NAV, "/")).toEqual(["Home", null]);
    expect(labels(ANNOTATOR_NAV, "/questions")).toEqual(["My work", "My questions"]);
    expect(labels(ANNOTATOR_NAV, "/questions/9e3e")).toEqual(["My work", "My questions"]);
    expect(labels(ANNOTATOR_NAV, "/progress")).toEqual(["My work", "My progress"]);
    expect(labels(ANNOTATOR_NAV, "/check/12")).toEqual(["Check", null]);
  });

  it("gives a grounder no Write or My questions", () => {
    expect(GROUNDER_NAV.map((item) => item.href)).not.toContain("/write");
    expect(GROUNDER_NAV.map((item) => item.href)).not.toContain("/questions");
    expect(labels(GROUNDER_NAV, "/progress")).toEqual(["My progress", null]);
  });
});
