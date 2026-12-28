/**
 * The site's navigation: a few top tabs, each owning a group of pages that it
 * shows as a row of sub-tabs. Plain data, so the layout (a server component)
 * can pass it to the client NavBar.
 */

/** A link owns its href and every page under it, plus those under any `also` prefix. */
export type NavLink = { href: string; label: string; also?: string[] };

export type NavItem = NavLink & {
  /** The pages in this tab's group. A tab with none has no sub-tab row. */
  sub?: NavLink[];
};

export const ANNOTATOR_NAV: NavItem[] = [
  { href: "/", label: "Home" },
  { href: "/write", label: "Write" },
  { href: "/check", label: "Check" },
  {
    href: "/questions",
    label: "My work",
    sub: [
      { href: "/questions", label: "My questions" },
      { href: "/progress", label: "My progress" },
    ],
  },
  { href: "/standings", label: "Standings" },
];

// Someone who only checks in the live sprints (see groundsOnlySql) has nothing to write and no questions of their own.
export const GROUNDER_NAV: NavItem[] = [
  { href: "/", label: "Home" },
  { href: "/check", label: "Check" },
  { href: "/progress", label: "My progress" },
  { href: "/standings", label: "Standings" },
];

// A baseliner only answers questions for the human baseline.
export const BASELINER_NAV: NavItem[] = [{ href: "/baseline", label: "Answer" }];

export const ADMIN_NAV: NavItem[] = [
  // Each sprint's pages carry their own tabs (see admin/sprints/SprintHeader), so no sub-tab row here.
  // Standings is open to everyone; only the admin can switch on real names there.
  { href: "/admin", label: "Sprints", also: ["/admin/sprints", "/admin/models/check", "/standings"] },
  {
    href: "/admin/questions",
    label: "Questions",
    sub: [
      { href: "/admin/questions", label: "All questions" },
      { href: "/admin/images", label: "Images" },
      { href: "/admin/export", label: "Export" },
    ],
  },
  {
    href: "/admin/benchmark",
    label: "Results",
    sub: [
      { href: "/admin/benchmark", label: "Benchmark" },
      { href: "/admin/benchmark/answers", label: "Answers" },
      { href: "/admin/baseline", label: "Human baseline" },
      { href: "/admin/models", label: "Models" },
    ],
  },
  { href: "/admin/annotators", label: "People" },
  {
    href: "/admin/settings",
    label: "Settings",
    sub: [
      { href: "/admin/taxonomy", label: "Taxonomy" },
      { href: "/admin/videos", label: "Videos" },
      { href: "/admin/account", label: "Account" },
    ],
  },
];

/** "/" and "/admin" are homes, so they own only themselves; any other prefix owns its sub-pages too. */
function owns(prefix: string, pathname: string): boolean {
  if (prefix === "/" || prefix === "/admin") return pathname === prefix;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** How specifically a link owns a path: the length of its longest matching prefix, or -1. */
function score(link: NavLink, pathname: string): number {
  let best = -1;
  for (const prefix of [link.href, ...(link.also ?? [])]) {
    if (owns(prefix, pathname)) best = Math.max(best, prefix.length);
  }
  return best;
}

/**
 * The top tab and sub-tab that own a path. The most specific prefix wins, so
 * /admin/models/check belongs to Sprints → Model check, not Results → Models.
 */
export function activeNav(nav: NavItem[], pathname: string): { item: NavItem | null; sub: NavLink | null } {
  let item: NavItem | null = null;
  let sub: NavLink | null = null;
  let best = -1;
  for (const candidate of nav) {
    const own = score(candidate, pathname);
    if (own > best) {
      best = own;
      item = candidate;
      sub = null;
    }
    for (const link of candidate.sub ?? []) {
      const s = score(link, pathname);
      if (s > best) {
        best = s;
        item = candidate;
        sub = link;
      }
    }
  }
  // A path owned by the tab itself (e.g. /admin/settings) still lights the sub-tab that shares its href.
  if (item && !sub) sub = item.sub?.find((link) => score(link, pathname) >= 0) ?? null;
  return { item, sub };
}
