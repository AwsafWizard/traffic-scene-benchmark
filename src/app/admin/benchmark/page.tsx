import Link from "next/link";
import type { ReactNode } from "react";
import { adminStatement } from "@/server/adminPages";
import { bench, DROPS, FRONTIER, STATUSES, view, type GroupRow, type ViewParams } from "@/server/benchmark";
import { sql } from "@/server/db";
import { buildPrompt } from "@/server/models";
import { Meter } from "../../ui/charts";
import { PageHeader, Stat } from "../../ui/components";
import { button, card, input, link, select, td, th } from "../../ui/styles";

/** Below this many questions a group's numbers swing by ±10 points or more, so its row is faded. */
const SMALL = 30;

const p1 = (x: number) => (Number.isNaN(x) ? "—" : `${(x * 100).toFixed(1)}%`);
const p0 = (x: number) => (Number.isNaN(x) ? "—" : `${Math.round(x * 100)}%`);
const usd = (x: number) => `$${x.toFixed(2)}`;
const num = "tabular-nums text-right";
const TIER: Record<string, string> = {
  "proprietary-fast": "Proprietary, fast",
  "proprietary-reasoning": "Proprietary, reasoning",
  "open-small": "Open, ≤10B",
  "open-large": "Open, >10B",
  "open-reasoning": "Open, reasoning",
};

/** Green the further above chance, red below it; the tint is the chance-adjusted score. */
function heat(acc: number, chance: number) {
  if (Number.isNaN(acc)) return undefined;
  const t = (acc - chance) / (1 - chance);
  // Nearly every group is well above chance, so the green scale starts at 20% above it to keep differences visible.
  return t >= 0
    ? { backgroundColor: `rgb(16 185 129 / ${(0.04 + 0.5 * Math.min(1, Math.max(0, (t - 0.2) / 0.7))).toFixed(2)})` }
    : { backgroundColor: `rgb(239 68 68 / ${(0.12 + 0.4 * Math.min(1, -t)).toFixed(2)})` };
}

/** The list we expect to publish as the dataset; the page offers it as a one-click switch. */
const FINAL_LIST = "hard_1124";

/** The question sets, by run folder. */
const SET_LABEL: Record<string, string> = { "benchmark-all": "First set", "benchmark-2": "Second set", "benchmark-3": "Third set" };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
/** The page's tabs. The filters above them apply to every tab and carry over when switching. */
const BENCH_TABS = [
  { key: "overview", label: "Overview" },
  { key: "breakdowns", label: "Breakdowns" },
  { key: "analysis", label: "Analysis" },
  { key: "method", label: "Method" },
] as const;
type BenchTab = (typeof BENCH_TABS)[number]["key"];

export default async function BenchmarkPage({ searchParams }: PageProps<"/admin/benchmark">) {
  const params = await searchParams;
  // One statement: the admin check plus names for the people and sprints in the snapshot.
  const { rows } = await adminStatement({
    users: sql`select id, display_name, username from users`,
    sprints: sql`select id, name from sprints`,
    lists: sql`select l.name, l.description, coalesce(json_agg(i.question_id) filter (where i.question_id is not null), '[]') as ids
      from question_lists l left join question_list_items i on i.list = l.name group by l.name order by l.created_at`,
  });
  const lists = rows.lists as { name: string; description: string; ids: string[] }[];
  if (bench.questions.length === 0) {
    return (
      <div className="space-y-5">
        <PageHeader title="Benchmark results" />
        <p className={`${card} p-6 text-sm text-muted`}>
          No benchmark snapshot on this server. It isn&apos;t in git because it holds the answer key: write it with
          scripts/bench/site-data.py into data/benchmark-results.json, then deploy. Every model&apos;s answers are still on the{" "}
          <Link href="/admin/benchmark/answers" className={link}>answers page</Link>, which reads them from the database.
        </p>
      </div>
    );
  }
  const set = bench.sets.includes(one(params.set)) ? one(params.set) : "";
  const tab: BenchTab = BENCH_TABS.find((t) => t.key === one(params.tab))?.key ?? "overview";
  // A tab link keeps the filters; the default tab is left out of the address.
  const tabHref = (key: BenchTab) => {
    const q = new URLSearchParams();
    for (const k of ["set", "list", "status", "drop", "target"]) if (one(params[k])) q.set(k, one(params[k]));
    if (key !== "overview") q.set("tab", key);
    return q.size ? `/admin/benchmark?${q}` : "/admin/benchmark";
  };
  const chosenList = lists.find((l) => l.name === one(params.list));
  const list = chosenList?.name ?? "";
  // A list is usually wanted whole, so with one chosen the status defaults to every status.
  const status = (one(params.status) in STATUSES ? one(params.status) : list ? "all" : "accepted") as ViewParams["status"];
  const drop = (one(params.drop) in DROPS ? one(params.drop) : "") as ViewParams["drop"];
  const targetPct = Math.min(100, Math.max(1, Number(one(params.target)) || 65));
  const v = view(
    { set, list, status, drop, target: drop === "mean" || drop === "every" ? targetPct / 100 + 1e-9 : 0 },
    chosenList && new Set(chosenList.ids),
  );
  const { facts, leaderboard, breakdown, DIMENSIONS, positionBias, agreement, difficulty, ensemble, humanVsModels, checkers, hardest } = v;
  const frontierNames = FRONTIER.map((m) => bench.models[m].short).join(" and ");
  const setCount = (s: string) => bench.questions.filter((q) => q.set === s).length;
  // One click between everything and each question list, the final dataset first. Status goes
  // back to its default (every status for a list), the other filters and the tab stay.
  const pickHref = (name: string) => {
    const q = new URLSearchParams();
    for (const k of ["set", "drop", "target"]) if (one(params[k])) q.set(k, one(params[k]));
    if (name) q.set("list", name);
    if (tab !== "overview") q.set("tab", tab);
    return q.size ? `/admin/benchmark?${q}` : "/admin/benchmark";
  };
  const inSnapshot = new Set(bench.questions.map((q) => q.id));
  const picks = [
    { name: "", label: "All questions", n: bench.questions.length },
    ...[...lists]
      .sort((a, b) => Number(b.name === FINAL_LIST) - Number(a.name === FINAL_LIST))
      .map((l) => ({ name: l.name, label: l.name === FINAL_LIST ? `Final dataset · ${l.name}` : l.name, n: l.ids.length })),
  ];
  const missing = chosenList ? chosenList.ids.filter((id) => !inSnapshot.has(id)).length : 0;
  const switcher = lists.length > 0 && (
    <nav aria-label="Dataset" className="flex flex-wrap items-center gap-2">
      {picks.map((p) => (
        <Link
          key={p.name}
          href={pickHref(p.name)}
          aria-current={p.name === list ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${p.name === list ? "border-accent bg-accent text-white" : "border-line hover:border-accent"}`}
        >
          {p.label} <span className={`tabular-nums ${p.name === list ? "text-white/80" : "text-muted"}`}>{p.n.toLocaleString()}</span>
        </Link>
      ))}
      {missing > 0 && (
        <span className="text-xs text-amber-700 dark:text-amber-400">
          {missing.toLocaleString()} of this list&apos;s {chosenList!.ids.length.toLocaleString()} questions have no model answers in the snapshot, so they aren&apos;t counted.
        </span>
      )}
    </nav>
  );
  const filters = (
    <form className={`${card} grid items-end gap-2 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_2fr_auto_auto]`}>
      {tab !== "overview" && <input type="hidden" name="tab" value={tab} />}
      <label className="text-xs text-muted">
        Questions
        <select name="set" defaultValue={set} className={`${select} mt-1`}>
          <option value="">Every set ({bench.questions.length.toLocaleString()})</option>
          {bench.sets.map((s) => <option key={s} value={s}>{SET_LABEL[s] ?? s} ({setCount(s).toLocaleString()})</option>)}
        </select>
      </label>
      <label className="text-xs text-muted">
        Question list
        <select name="list" defaultValue={list} className={`${select} mt-1`}>
          <option value="">Any</option>
          {lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.ids.length.toLocaleString()})</option>)}
        </select>
      </label>
      <label className="text-xs text-muted">
        Status when run
        <select name="status" defaultValue={status} className={`${select} mt-1`}>
          {Object.entries(STATUSES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <label className="text-xs text-muted">
        Leave out
        <select name="drop" defaultValue={drop} className={`${select} mt-1`}>
          {Object.entries(DROPS).map(([k, l]) => <option key={k} value={k}>{l.replace("both frontier", `both frontier (${frontierNames})`).replace("either frontier", `either frontier (${frontierNames})`)}</option>)}
        </select>
      </label>
      <label className="text-xs text-muted">
        Target %
        <input name="target" type="number" min={1} max={100} defaultValue={targetPct} className={`${input} mt-1 w-24`} />
      </label>
      <button className={button}>Show</button>
    </form>
  );
  if (facts.questions === 0) {
    return (
      <div className="space-y-5">
        <PageHeader title="Benchmark results" />
        {switcher}
        {filters}
        <p className={`${card} p-6 text-sm text-muted`}>No questions match these filters.</p>
      </div>
    );
  }
  const people = new Map(rows.users.map((u) => [u.id as string, `${u.display_name} (@${u.username})`]));
  const sprintNames = new Map(rows.sprints.map((s) => [s.id as number, s.name as string]));
  const person = (id: string) => people.get(id) ?? `Unknown user ${id.slice(0, 8)}`;

  // A model that was not run on any question in this view has no row (and no column below).
  const board = leaderboard().filter((r) => r.notRun < facts.questions || facts.questions === 0);
  // Model columns everywhere follow the leaderboard, best first.
  const order = board.map((r) => bench.models.indexOf(r.model));
  const cols = order.map((m) => bench.models[m]);
  const best = board[0];
  const rowOf = new Map(board.map((r) => [r.model.slug, r]));
  const ens = ensemble();
  const hvm = humanVsModels();
  const agree = agreement();
  const hard = hardest(1);
  // Fixed, whatever the filters: the full set with the fewest questions left out to put every model under 60%.
  const under60 = view({ set: "", status: "all", drop: "every", target: 0.6 });
  const under60Rows = under60.leaderboard();
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  const sections: { id: string; title: string; groups: GroupRow[]; label?: (key: string) => string; intro?: ReactNode }[] = [
    ...DIMENSIONS.map((d) => {
      const groups = breakdown(d.keyOf);
      groups.sort(d.sort === "n" ? (a, b) => b.n - a.n : (a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
      return { id: d.id, title: d.title, groups };
    }),
    {
      id: "sprint",
      title: "Sprint",
      groups: breakdown((q) => String(q.sprint)).sort((a, b) => Number(a.key) - Number(b.key)),
      label: (key: string) => sprintNames.get(Number(key)) ?? bench.questions.find((q) => String(q.sprint) === key)!.sprintName,
    },
    {
      id: "set",
      title: "Question set",
      groups: breakdown((q) => q.set).sort((a, b) => bench.sets.indexOf(a.key) - bench.sets.indexOf(b.key)),
      label: (key: string) => SET_LABEL[key] ?? key,
    },
    {
      id: "status",
      title: "Status when run",
      groups: breakdown((q) => q.status).sort((a, b) => b.n - a.n),
    },
    {
      id: "author",
      title: "Annotator (who wrote the question)",
      groups: breakdown((q) => q.author).sort((a, b) => b.n - a.n),
      label: person,
      intro: (
        <>
          Low model accuracy on someone&apos;s questions means their questions are harder for models, not that they are wrong:
          with the default filter every question here was accepted by checkers. Compare the Human column to see whether people
          found them hard too.
        </>
      ),
    },
  ];

  return (
    <div className="space-y-10">
      <PageHeader
        title="Benchmark results"
        sub={
          <>
            {facts.questions.toLocaleString()} multiple-choice questions on {facts.images.toLocaleString()} images
            ({set ? SET_LABEL[set] ?? set : "every set"}{list ? `, list ${list}` : ""}, {STATUSES[status].toLowerCase()}
            {v.removed ? `, ${v.removed.toLocaleString()} left out` : ""}), {board.length} models, run through OpenRouter,
            last run finished {bench.frozenAt}.
            {chosenList && <> List {list}: {chosenList.description}</>}
          </>
        }
        actions={<Link href="/admin/benchmark/answers" className={link}>Every question and answer</Link>}
      />

      <div className="space-y-3">
        {switcher}
        {filters}
      </div>

      <nav aria-label="Benchmark" className="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-line)]">
        {BENCH_TABS.map((t) => (
          <Link
            key={t.key}
            href={tabHref(t.key)}
            aria-current={t.key === tab ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm transition ${
              t.key === tab ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <>
          {drop && (
            <Section
              id="removal"
              title="Effect of leaving questions out"
              intro={
                <>
                  {DROPS[drop].replace("the target", `${targetPct}%`).replace("frontier models", `frontier models (${frontierNames})`)}:{" "}
                  {v.removed.toLocaleString()} of {v.base.toLocaleString()} questions left out ({p1(v.removed / v.base)}),{" "}
                  {facts.questions.toLocaleString()} kept. Everything below is on the kept questions only.
                  {(drop === "mean" || drop === "every") &&
                    " The questions most models got right go first (those both frontier models got right break ties)."}
                  {drop === "every" && " That is a greedy answer: a cleverer pick might need a few fewer."}
                  {" "}Leaving out questions because these models got them right flatters the drop: a model that wasn&apos;t in the run
                  would fall less. Report it as a filtered hard subset, next to the full set.
                </>
              }
            >
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Model</th>
                    <th className={`${th} text-right`}>Before ({v.base.toLocaleString()})</th>
                    <th className={`${th} text-right`}>After ({facts.questions.toLocaleString()})</th>
                    <th className={`${th} text-right`}>Change (points)</th>
                  </tr>
                </thead>
                <tbody>
                  {board.map((r) => {
                    const before = v.baseAccs[bench.models.indexOf(r.model)];
                    return (
                      <tr key={r.model.slug}>
                        <td className={`${td} font-medium`}>{r.model.name}</td>
                        <td className={`${td} ${num}`}>{p1(before)}</td>
                        <td className={`${td} ${num} font-medium`}>{p1(r.accuracy)}</td>
                        <td className={`${td} ${num}`}>{((r.accuracy - before) * 100).toFixed(1)}</td>
                      </tr>
                    );
                  })}
                  <tr className="font-medium">
                    <td className={td}>Models&apos; mean</td>
                    <td className={`${td} ${num}`}>{p1(v.baseAccs.reduce((a, b) => a + b, 0) / v.baseAccs.length)}</td>
                    <td className={`${td} ${num}`}>{p1(board.reduce((a, r) => a + r.accuracy, 0) / board.length)}</td>
                    <td className={`${td} ${num}`}>
                      {(((board.reduce((a, r) => a + r.accuracy, 0) - v.baseAccs.reduce((a, b) => a + b, 0)) / board.length) * 100).toFixed(1)}
                    </td>
                  </tr>
                </tbody>
              </Table>
            </Section>
          )}

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Questions" value={facts.questions.toLocaleString()} sub={`${facts.marked} with marks drawn in`} />
            <Stat label="Images" value={facts.images.toLocaleString()} />
            <Stat label="Chance" value={p1(facts.chance)} sub="random guessing" />
            <Stat label="Human" value={p1(facts.human)} sub={`blind, on ${facts.humanQuestions} questions`} />
            <Stat label="Best model" value={p1(best.accuracy)} sub={best.model.name} />
            <Stat label="API cost" value={usd(facts.cost)} sub="all models, these questions" />
          </div>

          <Section id="leaderboard" title="Leaderboard" intro="All questions, best accuracy first.">
            <Table>
              <thead>
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Model</th>
                  <th className={`${th} text-right`}>Accuracy</th>
                  <th className={`${th} min-w-24`}><span className="sr-only">Accuracy bar</span></th>
                  <th className={`${th} text-right`}>95% CI</th>
                  <th className={`${th} text-right`}>Above chance</th>
                  <th className={`${th} text-right`}>On human subset</th>
                  <th className={`${th} text-right`}>vs human</th>
                  <th className={`${th} text-right`}>No answer</th>
                  <th className={`${th} text-right`}>Avg tokens out</th>
                  <th className={`${th} text-right`}>Median time</th>
                  <th className={`${th} text-right`}>Cost</th>
                </tr>
              </thead>
              <tbody>
                {board.map((r, i) => (
                  <tr key={r.model.slug}>
                    <td className={`${td} ${num} text-muted`}>{i + 1}</td>
                    <td className={`${td} min-w-56`}>
                      <div className="font-medium">{r.model.name}</div>
                      <div className="text-xs text-muted">{TIER[r.model.tier] ?? r.model.tier}</div>
                      {r.notRun > 0 && <div className="text-xs text-muted">Not run on {r.notRun} questions, left out of its scores</div>}
                    </td>
                    <td className={`${td} ${num} font-medium`}>{p1(r.accuracy)}</td>
                    <td className={`${td} align-middle`}><Meter value={r.accuracy} max={1} /></td>
                    <td className={`${td} ${num} whitespace-nowrap text-muted`}>{p1(r.ci[0])}–{p1(r.ci[1])}</td>
                    <td className={`${td} ${num}`}>{p1(r.adjusted)}</td>
                    <td className={`${td} ${num}`}>{p1(r.onHuman)}</td>
                    <td className={`${td} ${num} ${r.onHuman >= facts.human ? "text-emerald-600 dark:text-emerald-400" : "text-muted"}`}>
                      {r.onHuman >= facts.human ? "+" : "−"}{(Math.abs(r.onHuman - facts.human) * 100).toFixed(1)}
                    </td>
                    <td className={`${td} ${num}`}>{r.noAnswer}</td>
                    <td className={`${td} ${num}`}>{r.tokensOut.toLocaleString()}</td>
                    <td className={`${td} ${num}`}>{(r.latencyMs / 1000).toFixed(1)}s</td>
                    <td className={`${td} ${num}`}>{usd(r.cost)}</td>
                  </tr>
                ))}
                <tr className="font-medium">
                  <td className={td} />
                  <td className={td}>Human (blind checkers)</td>
                  <td className={`${td} ${num} text-muted`}>—</td>
                  <td className={td} />
                  <td className={`${td} ${num} text-muted`}>—</td>
                  <td className={`${td} ${num}`}>{p1(facts.humanAdjusted)}</td>
                  <td className={`${td} ${num}`}>{p1(facts.human)}</td>
                  <td className={`${td} ${num} text-muted`}>0.0</td>
                  <td className={`${td} ${num} text-muted`} colSpan={4}>
                    {facts.humanQuestions} consensus and inferential questions
                  </td>
                </tr>
              </tbody>
            </Table>
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label="Majority vote of all models" value={p1(ens.vote)} sub="the most-picked option; a tie counts as wrong" />
              <Stat label="At least one model right" value={p1(ens.any)} sub="upper bound if you could pick the right model per question" />
              <Stat label="Every model right" value={p1(ens.all)} sub="questions no model gets wrong" />
            </div>
          </Section>

          <Section id="tiers" title="Tiers" intro="Models grouped by kind. Mean is the plain average of the models in the tier.">
            <Table>
              <thead>
                <tr>
                  <th className={th}>Tier</th>
                  <th className={th}>Models</th>
                  <th className={`${th} text-right`}>Mean accuracy</th>
                  <th className={`${th} text-right`}>Best</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(TIER).map((tier) => {
                  const rs = board.filter((r) => r.model.tier === tier);
                  if (rs.length === 0) return null;
                  return (
                    <tr key={tier}>
                      <td className={`${td} font-medium`}>{TIER[tier]}</td>
                      <td className={td}>{rs.map((r) => r.model.name).join(", ")}</td>
                      <td className={`${td} ${num}`}>{p1(rs.reduce((a, r) => a + r.accuracy, 0) / rs.length)}</td>
                      <td className={`${td} ${num}`}>{p1(rs[0].accuracy)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Section>
        </>
      )}

      {tab === "breakdowns" && (
        <>
      <nav aria-label="Breakdowns" className="flex flex-wrap gap-2 text-sm">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-full border border-line px-3 py-1 text-muted hover:text-foreground">{s.title}</a>
        ))}
      </nav>

          {sections.map((s) => (
            <Section key={s.id} id={s.id} title={`By ${s.title.toLowerCase()}`} intro={s.intro}>
              <Breakdown groups={s.groups} label={s.label} order={order} cols={cols} />
            </Section>
          ))}
        </>
      )}

      {tab === "analysis" && (
        <>
          <Section
            id="checkers"
            title="Checkers against models"
            intro="Each checker's blind answers (given before seeing the setter's answer), next to the models on exactly the same questions."
          >
            <Table>
              <thead>
                <tr>
                  <th className={th}>Checker</th>
                  <th className={`${th} text-right`}>Blind answers</th>
                  <th className={`${th} text-right`}>Blind accuracy</th>
                  <th className={`${th} text-right`}>Models&apos; mean, same questions</th>
                  <th className={`${th} text-right`}>Best model, same questions</th>
                </tr>
              </thead>
              <tbody>
                {checkers().sort((a, b) => b.n - a.n).map((c) => (
                  <tr key={c.id} className={c.n < SMALL ? "opacity-60" : ""}>
                    <td className={td}>{person(c.id)}</td>
                    <td className={`${td} ${num}`}>{c.n}</td>
                    <td className={`${td} ${num} font-medium`}>{p1(c.accuracy)}</td>
                    <td className={`${td} ${num}`}>{p1(c.modelsMean)}</td>
                    <td className={`${td} ${num}`}>{p1(c.modelsBest)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat label="Checkers and models both right" value={hvm.both} sub={`of ${hvm.n}: over half the blind answers right, most models right`} />
              <Stat label="Only checkers right" value={hvm.humanOnly} sub="over half the blind answers right, most models wrong" />
              <Stat label="Only models right" value={hvm.modelsOnly} sub="most models right, half or fewer blind answers right" />
              <Stat label="Both wrong" value={hvm.neither} sub="half or fewer blind answers right, most models wrong" />
            </div>
          </Section>

          <Section
            id="position"
            title="Letter position bias"
            intro="Accuracy by the letter the correct option was shown under. Options were shuffled, so an unbiased model scores about the same under every letter."
          >
            <Table>
              <thead>
                <tr>
                  <th className={th}>Model</th>
                  {"ABCDE".split("").map((l) => <th key={l} className={`${th} text-right`}>Correct is {l}</th>)}
                  <th className={`${th} text-right`}>Picked A (2 options)</th>
                  <th className={`${th} text-right`}>A was correct (2 options)</th>
                </tr>
              </thead>
              <tbody>
                {positionBias().filter((r) => rowOf.has(r.model.slug)).sort((a, b) => order.indexOf(bench.models.indexOf(a.model)) - order.indexOf(bench.models.indexOf(b.model))).map((r) => (
                  <tr key={r.model.slug}>
                    <td className={`${td} font-medium`}>{r.model.name}</td>
                    {r.byLetter.map((h, i) => (
                      <td key={i} className={`${td} ${num} ${h.n < SMALL ? "opacity-60" : ""}`} title={`${h.right} of ${h.n}`}>
                        {p0(h.right / h.n)} <span className="text-xs text-muted">({h.n})</span>
                      </td>
                    ))}
                    <td className={`${td} ${num} font-medium`}>{p1(r.pickedA)}</td>
                    <td className={`${td} ${num} text-muted`}>{p1(r.correctA)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Section>

          <Section
            id="agreement"
            title="Model agreement"
            intro="Share of questions on which two models chose the same option. High agreement between weak models means they make the same mistakes."
          >
            <Table>
              <thead>
                <tr>
                  <th className={th} />
                  {cols.map((m) => <th key={m.slug} className={`${th} text-right`} title={m.name}>{m.short}</th>)}
                </tr>
              </thead>
              <tbody>
                {order.map((a) => (
                  <tr key={a}>
                    <td className={`${td} whitespace-nowrap font-medium`}>{bench.models[a].short}</td>
                    {order.map((b) => (
                      <td key={b} className={`${td} ${num} ${a === b ? "text-muted" : ""}`}
                        style={a === b ? undefined : { backgroundColor: `rgb(99 102 241 / ${((agree[a][b] - 0.5) * 0.9).toFixed(2)})` }}>
                        {a === b ? "—" : p0(agree[a][b])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Section>

          <Section
            id="difficulty"
            title="Question difficulty"
            intro={`How many of the ${bench.models.length} models got each question right, and how the checkers did on those questions.`}
          >
            <Table>
              <thead>
                <tr>
                  <th className={th}>Models right</th>
                  <th className={`${th} text-right`}>Questions</th>
                  <th className={`${th} min-w-32`}><span className="sr-only">Share bar</span></th>
                  <th className={`${th} text-right`}>Share</th>
                  <th className={`${th} text-right`}>Human (n)</th>
                  <th className={`${th} text-right`}>Chance</th>
                </tr>
              </thead>
              <tbody>
                {difficulty().map((d) => (
                  <tr key={d.k}>
                    <td className={`${td} ${num} font-medium`}>{d.k} of {bench.models.length}</td>
                    <td className={`${td} ${num}`}>{d.n}</td>
                    <td className={`${td} align-middle`}><Meter value={d.n} max={facts.questions} /></td>
                    <td className={`${td} ${num}`}>{p1(d.n / facts.questions)}</td>
                    <td className={`${td} ${num}`}>{p0(d.human)} <span className="text-xs text-muted">({d.humanN})</span></td>
                    <td className={`${td} ${num} text-muted`}>{p0(d.chance)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Section>

          <Section
            id="hardest"
            title="Hardest questions"
            intro={`The ${hard.length} questions that no model, or only one, got right. Worth a second look: some are genuinely hard, some may have a debatable answer.`}
          >
            <details className={card}>
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Show {hard.length} questions</summary>
              <Table bare>
                <thead>
                  <tr>
                    <th className={th}>Question</th>
                    <th className={th}>Subtype</th>
                    <th className={th}>Correct answer</th>
                    <th className={th}>Models picked instead</th>
                    <th className={`${th} text-right`}>Models right</th>
                    <th className={`${th} text-right`}>Human</th>
                  </tr>
                </thead>
                <tbody>
                  {hard.map((h) => (
                    <tr key={h.q.id}>
                      <td className={td}>
                        <Link href={`/admin/questions/${h.q.id}`} className={`${link} font-mono text-xs`}>{h.q.code}</Link>
                        <div className="mt-0.5 max-w-md">{h.q.prompt}</div>
                      </td>
                      <td className={`${td} text-muted`}>{h.q.sub} · {h.q.v}</td>
                      <td className={td}>{h.q.options.find(([id]) => id === h.q.correct)?.[1]}</td>
                      <td className={td}>
                        {h.topWrong ? <>{h.topWrong.text} <span className="text-muted">({h.topWrong.n})</span></> : "—"}
                        {h.noAnswer > 0 && <div className="text-xs text-muted">{h.noAnswer} gave no answer</div>}
                      </td>
                      <td className={`${td} ${num}`}>{h.right}</td>
                      <td className={`${td} ${num}`}>{h.human === null ? "—" : p0(h.human)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </details>
          </Section>

          <Section
            id="under60"
            title="Full set with every model under 60%"
            intro={
              <>
                Always on all {under60.base.toLocaleString()} multiple-choice questions (every set, every status), whatever the filters
                above. Leaving out the questions most models got right first, {under60.removed.toLocaleString()} (
                {p1(under60.removed / under60.base)}) have to go before every model is under 60%; {under60.facts.questions.toLocaleString()}{" "}
                are kept. Chance on the kept questions is {p1(under60.facts.chance)}, so check the weaker models against it.
              </>
            }
          >
            <Table>
              <thead>
                <tr>
                  <th className={th}>Model</th>
                  <th className={`${th} text-right`}>Full set ({under60.base.toLocaleString()})</th>
                  <th className={`${th} text-right`}>After leaving out ({under60.facts.questions.toLocaleString()})</th>
                </tr>
              </thead>
              <tbody>
                {under60Rows.map((r) => (
                  <tr key={r.model.slug}>
                    <td className={`${td} font-medium`}>{r.model.name}</td>
                    <td className={`${td} ${num}`}>{p1(under60.baseAccs[bench.models.indexOf(r.model)])}</td>
                    <td className={`${td} ${num} font-medium`} title={`${(r.accuracy * 100).toFixed(2)}%`}>{p1(r.accuracy)}</td>
                  </tr>
                ))}
                <tr className="font-medium">
                  <td className={td}>Models&apos; mean</td>
                  <td className={`${td} ${num}`}>{p1(avg(under60.baseAccs))}</td>
                  <td className={`${td} ${num}`}>{p1(avg(under60Rows.map((r) => r.accuracy)))}</td>
                </tr>
              </tbody>
            </Table>
          </Section>
        </>
      )}

      {tab === "method" && (
        <>
          <Section id="glossary" title="What each column means">
            <dl className={`${card} grid gap-x-8 gap-y-3 p-5 text-sm sm:grid-cols-2`}>
              {GLOSSARY.map(([term, text]) => (
                <div key={term}>
                  <dt className="font-medium">{term}</dt>
                  <dd className="text-muted">{text}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="models" title="Models and settings" intro="Exactly how each model was called. Settings that differ from the plan say why.">
            <Table>
              <thead>
                <tr>
                  <th className={th}>Model</th>
                  <th className={th}>OpenRouter id</th>
                  <th className={th}>Served by</th>
                  <th className={th}>Settings</th>
                  <th className={`${th} text-right`}>Avg tokens in</th>
                  <th className={th}>Note</th>
                </tr>
              </thead>
              <tbody>
                {cols.map((m) => (
                  <tr key={m.slug}>
                    <td className={`${td} font-medium`}>{m.name}</td>
                    <td className={`${td} font-mono text-xs`}>{m.openrouter}</td>
                    <td className={td}>{m.providers.join(", ")}</td>
                    <td className={td}>{m.settings}</td>
                    <td className={`${td} ${num}`}>{rowOf.get(m.slug)!.tokensIn.toLocaleString()}</td>
                    <td className={`${td} text-muted`}>{m.note ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="text-sm text-muted">
              Every model got the same prompt and the same image (1,600 px wide, marks drawn in), with the options shuffled
              separately for each model and question. Output was capped at 16,000 tokens. A reply with no answer letter counts as
              wrong and was not asked again; failed calls (rate limits, provider errors) were retried until answered.
            </p>
          </Section>

          <Section id="prompt" title="Prompt" intro="The exact text sent with each image. The second form is used when the setter drew marks.">
            <div className="grid gap-3 lg:grid-cols-2">
              {[false, true].map((marked) => (
                <pre key={String(marked)} className={`${card} whitespace-pre-wrap p-4 text-xs leading-relaxed`}>
                  {buildPrompt("<question>", [{ id: "a", text: "<option>" }, { id: "b", text: "<option>" }, { id: "c", text: "<option>" }], ["a", "b", "c"], marked)}
                </pre>
              ))}
            </div>
          </Section>

          <p className="text-xs text-muted">
            These are stored results: editing or adding questions does not change them until the benchmark is run
            again. Status is each question&apos;s status when it was run. Source:{" "}
            <span className="font-mono">data/benchmark-results.json</span> ({bench.name}), written by{" "}
            <span className="font-mono">scripts/bench/site-data.py</span> from the run folders (or from a downloaded
            dataset archive, through <span className="font-mono">scripts/bench/from-kit.py</span> first). Adding a run
            means regenerating that file and deploying.
          </p>
        </>
      )}
    </div>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {intro && <p className="mt-1 max-w-3xl text-sm text-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function Table({ children, bare = false }: { children: ReactNode; bare?: boolean }) {
  return (
    <div className={`${bare ? "" : card} overflow-x-auto`}>
      <table className="w-full text-sm">{children}</table>
    </div>
  );
}

/** One row per group: its size, chance, the checkers, every model (best first) and the models' mean, tinted by how far above chance. */
function Breakdown({ groups, label, order, cols }: {
  groups: GroupRow[];
  label?: (key: string) => string;
  order: number[];
  cols: { slug: string; name: string; short: string }[];
}) {
  return (
    <Table>
      <thead>
        <tr>
          <th className={th}>Group</th>
          <th className={`${th} text-right`}>n</th>
          <th className={`${th} text-right`}>Chance</th>
          <th className={`${th} text-right`}>Human (n)</th>
          <th className={`${th} text-right`}>Models&apos; mean</th>
          {cols.map((m) => <th key={m.slug} className={`${th} text-right`} title={m.name}>{m.short}</th>)}
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => (
          <tr key={g.key} className={g.n < SMALL ? "opacity-60" : ""}>
            <td className={`${td} min-w-44 font-medium`}>{label ? label(g.key) : g.key}</td>
            <td className={`${td} ${num}`}>{g.n}</td>
            <td className={`${td} ${num} text-muted`}>{p0(g.chance)}</td>
            <td className={`${td} ${num} whitespace-nowrap`} style={heat(g.human, g.chance)}>
              {p0(g.human)} <span className="text-xs text-muted">({g.humanN})</span>
            </td>
            <td className={`${td} ${num} font-medium`} style={heat(g.mean, g.chance)}>{p0(g.mean)}</td>
            {order.map((m) => (
              <td key={m} className={`${td} ${num}`} style={heat(g.models[m], g.chance)}>{p0(g.models[m])}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

const GLOSSARY: [string, ReactNode][] = [
  ["Accuracy", "Share of questions where the model's answer letter was the correct option. A reply with no letter counts as wrong."],
  [
    "95% CI",
    "The range the accuracy would likely fall in on another sample of questions like these (bootstrap, resampling whole images, since questions on one image move together). Two models whose ranges overlap a lot cannot be told apart.",
  ],
  [
    "Chance",
    "The score from guessing at random: 1 ÷ number of options, averaged over the questions. 50% on yes/no questions, 25% on four options.",
  ],
  [
    "Above chance",
    "Accuracy with guessing taken out: (accuracy − chance) ÷ (1 − chance). 0% is no better than guessing, 100% is every answer right. Use it to compare groups with different numbers of options.",
  ],
  [
    "Human",
    "The checkers' blind answers, given before they saw the setter's answer, averaged per question. Only consensus (C) and inferential (I) questions have them. It reads high by design: a C question is only accepted when both checkers' blind answers match the setter's, unless an admin overrode the check.",
  ],
  ["Human (n)", "The human score, with the number of questions in the group that have blind answers in brackets."],
  ["On human subset", "The model's accuracy on exactly the questions that have blind human answers. This, not overall accuracy, is the fair comparison with Human."],
  ["vs human", "On human subset minus Human, in percentage points. Positive means the model beat the checkers on the same questions."],
  ["No answer", "Replies with no answer letter: usually the model reasoned until the 16,000-token limit. Counted as wrong."],
  ["Avg tokens out", "Average tokens the model produced per question, its thinking included. Drives cost and time."],
  ["Avg tokens in", "Average prompt size per question, the image included. Differs by model because each one counts image tokens its own way."],
  ["Median time", "Typical seconds from sending a question to getting the full reply, through OpenRouter."],
  ["Cost", "What OpenRouter charged for the final answer to every question, in US dollars. Calls refused by rate limits cost nothing."],
  ["n", "Number of questions in the group. Rows with fewer than 30 are faded: their percentages can swing by 10 points or more."],
  ["Models' mean", "Plain average of all the models' accuracy on the group: how hard the group is for models in general."],
  ["Cell colour", "Green: above chance, darker the further above. Red: below chance, which means the models are systematically misled."],
  ["Verifiability", "V (verifiable): accepted on the setter's answer without a human check, so no blind answers. C (consensus): two checkers answer blind; accepted when all three pick the same option. I (inferential): two checkers in turn, each answering blind before judging; accepted when both agree with the setter."],
  ["Tier", "Proprietary fast models (thinking at its lowest setting), proprietary reasoning, open models up to 10B parameters, open models above 10B, and open reasoning models."],
  ["Majority vote", "The option most models picked, taken as one answer. If it beats the best model, the models' mistakes don't overlap much."],
  ["Correct is A / B / …", "Accuracy on the questions where the correct option was shown under that letter, with the count in brackets."],
  ["Picked A (2 options)", "On two-option questions, how often the model answered A. Compare with A was correct: a large gap is a letter preference."],
  ["Agreement", "Share of questions on which two models chose the same option, right or wrong."],
  ["Models right", "How many of the models answered a question correctly. 0 of 10 are the questions every model fails."],
];
