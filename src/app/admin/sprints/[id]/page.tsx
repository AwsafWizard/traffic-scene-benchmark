import Link from "next/link";
import { notFound } from "next/navigation";
import { adminStatement } from "@/server/adminPages";
import { sql } from "@/server/db";
import {
  expertBaselineSql, getSprintSql, listSprintsSql, sprintAssignmentsSql, sprintGroundersSql, sprintTeamSql, writingSprintSql,
  type Assignment, type BaselineRow, type Sprint, type SprintGrounder, type SprintListRow, type TeamMember,
} from "@/server/sprints";
import { EXPERT, expertAccuracy } from "../../../standings/score";
import { groundingAgreementSql, type GroundingAgreement } from "@/server/stats";
import { taxonomySql, type Category } from "@/server/taxonomy";
import { listAnnotatorsSql, type Annotator } from "@/server/users";
import { addAssignmentAction, sprintOpAction, updateSprintAction } from "../../../actions/admin";
import { Help, Notice, pct, Progress, Stat } from "../../../ui/components";
import Countdown from "../../../ui/Countdown";
import SubmitButton from "../../../ui/SubmitButton";
import { PenLine, Play, RotateCcw, Save, Shuffle, Square, UserPlus, Users } from "lucide-react";
import { button, buttonDanger, buttonSecondary, card, icon, input, label, select, td, th } from "../../../ui/styles";
import ActionForm from "../../ActionForm";
import DeadlineForm from "../../DeadlineForm";
import SprintHeader from "../SprintHeader";
import TeamPicker from "./TeamPicker";

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const day = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Writing progress against a target; amber once a topic goes past it. */
function TargetBar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const color = value > max ? "bg-amber-500" : width >= 100 ? "bg-emerald-500" : "bg-accent";
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-background" aria-label={`${value} of ${max}`}>
      <div className={`h-full ${color}`} style={{ width: `${width}%` }} />
    </div>
  );
}

/** What has become of a topic's questions: accepted, being checked, flagged, still waiting. */
function Outcome({ a }: { a: Pick<Assignment, "written" | "accepted" | "checking" | "flagged"> }) {
  if (a.written === 0) return <span className="text-xs text-muted">—</span>;
  const waiting = a.written - a.accepted - a.checking - a.flagged;
  const parts = [
    { n: a.accepted, bar: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-400", name: "accepted" },
    { n: a.checking, bar: "bg-accent", text: "text-accent", name: "checking" },
    { n: a.flagged, bar: "bg-red-500", text: "text-red-600 dark:text-red-400", name: "flagged" },
  ];
  return (
    <div className="min-w-36 space-y-1">
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-background">
        {parts.map((p) => p.n > 0 && <div key={p.name} className={p.bar} style={{ width: `${(p.n / a.written) * 100}%` }} />)}
      </div>
      <div className="flex flex-wrap gap-x-2 text-xs tabular-nums">
        {parts.map((p) => p.n > 0 && <span key={p.name} className={p.text}>{p.n} {p.name}</span>)}
        {waiting > 0 && <span className="text-muted">{waiting} not sent</span>}
      </div>
    </div>
  );
}

/** How many checked questions the setter and both checkers agree on, so far. */
function Agreement({ a }: { a: GroundingAgreement }) {
  const done = a.agreed + a.disagreed;
  const half = a.half_agreed + a.half_disagreed;
  if (done + a.waiting === 0) return null;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">Agreement</h2>
        <span className="text-xs text-muted">{done} of {done + a.waiting} C and I questions answered by both checkers</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Agree"
          value={<span className="text-emerald-700 dark:text-emerald-400">{a.agreed}</span>}
          sub={done > 0 ? `${pct(a.agreed, done)} · both checkers agree with the setter` : "None finished yet"}
        />
        <Stat
          label="Disagree"
          value={<span className="text-red-600 dark:text-red-400">{a.disagreed}</span>}
          sub={done > 0 ? `${pct(a.disagreed, done)} · at least one checker disagrees` : "None finished yet"}
        />
        <Stat
          label="Waiting"
          value={a.waiting}
          sub={half > 0 ? `${half} half done: ${a.half_agreed} agree so far, ${a.half_disagreed} disagree` : a.waiting > 0 ? "No answers in yet" : "Every question is finished"}
        />
      </div>
    </section>
  );
}

const STAGES = [
  { key: "setup", label: "Set up", at: (s: Sprint) => s.created_at },
  { key: "writing", label: "Writing", at: (s: Sprint) => s.writing_started_at },
  { key: "verifying", label: "Verifying", at: (s: Sprint) => s.verification_started_at },
  { key: "closed", label: "Closed", at: (s: Sprint) => s.closed_at },
] as const;

function StageTrack({ sprint }: { sprint: Sprint }) {
  const paused = sprint.status === "paused";
  const current = STAGES.findIndex((s) => s.key === (paused ? sprint.paused_from : sprint.status));
  return (
    <ol className="grid grid-cols-4 gap-2">
      {STAGES.map((stage, i) => {
        const at = stage.at(sprint);
        const state = i < current || sprint.status === "closed" ? "done" : i === current ? "now" : "later";
        const bar = state === "done" ? "bg-emerald-500" : state === "now" ? (paused ? "bg-muted/50" : "bg-accent") : "bg-line";
        return (
          <li key={stage.key} className="space-y-1.5">
            <div className={`h-1.5 rounded-full ${bar}`} />
            <div className={`text-xs ${state === "later" ? "text-muted" : "font-medium"}`}>
              {stage.label}
              {state === "now" && paused && <span className="font-normal text-muted"> · paused</span>}
            </div>
            <div className="text-xs text-muted tabular-nums">{at ? day(at) : "—"}</div>
          </li>
        );
      })}
    </ol>
  );
}

export default async function SprintPage({ params }: PageProps<"/admin/sprints/[id]">) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();

  // A check is done once the checker has answered, plus judged the setter's answer where the flow asks for that.
  const checkDone = sql`c.blind_choice is not null and (c.judgment is not null or not (q.verifiability = 'I'
    or q.question_type = 'description' or (q.verifiability = 'V' and c.blind_choice <> q.correct_option)))`;
  // One statement: the admin check, the sprint and every read (see server/adminPages).
  const { rows } = await adminStatement({
    sprint: getSprintSql(id),
    sprints: listSprintsSql(),
    assignments: sprintAssignmentsSql(id),
    annotators: listAnnotatorsSql({ activeOnly: true }),
    taxonomy: taxonomySql({ activeOnly: true }),
    grounders: sprintGroundersSql(id),
    team: sprintTeamSql(id),
    writing: writingSprintSql(),
    baseline: expertBaselineSql(id),
    agreement: groundingAgreementSql(id),
    counts: sql`
      select
        (select count(*)::int from questions where sprint_id = ${id} and status = 'written') as written,
        (select count(*)::int from questions where sprint_id = ${id} and status = 'written' and verifiability <> 'V') as ci,
        (select count(*)::int from questions q where q.sprint_id = ${id} and q.status = 'written' and q.verifiability <> 'V'
          and (select count(*) from question_checkers qc where qc.question_id = q.id) < 2) as missing,
        (select count(*)::int from questions q join subtypes st on st.id = q.subtype_id
          where q.sprint_id = ${id} and q.status = 'written' and not st.system and q.verifiability <> st.verifiability) as stale,
        (select count(*)::int from checks c join questions q on q.id = c.question_id where q.sprint_id = ${id}) as checks_total,
        (select count(*)::int from checks c join questions q on q.id = c.question_id where q.sprint_id = ${id} and ${checkDone}) as checks_done,
        (select count(*)::int from model_samples where sprint_id = ${id}) as sample`,
    checkerLoad: sql`
      select c.checker_id, count(*)::int as total, count(*) filter (where ${checkDone})::int as done
      from checks c join questions q on q.id = c.question_id
      where q.sprint_id = ${id} group by c.checker_id`,
  });
  const sprint = (rows.sprint[0] as Sprint | undefined) ?? null;
  if (!sprint) notFound();
  const sprints = rows.sprints as SprintListRow[];
  const assignments = rows.assignments as Assignment[];
  const annotators = rows.annotators as Annotator[];
  const taxonomy = rows.taxonomy as Category[];
  const grounders = rows.grounders as SprintGrounder[];
  const team = rows.team as TeamMember[];
  const writing = (rows.writing[0] as Sprint | undefined) ?? null;
  const counts = rows.counts[0] as { written: number; ci: number; missing: number; stale: number; checks_total: number; checks_done: number; sample: number };
  const checkerLoad = rows.checkerLoad as { checker_id: string; total: number; done: number }[];
  const baseline = rows.baseline as BaselineRow[];
  const agreement = rows.agreement[0] as GroundingAgreement;
  const expert = sprint.kind === "expert";
  // Another sprint being written blocks starting this one's writing, or resuming it there.
  const blocker = writing && writing.id !== id && (sprint.status === "setup" || sprint.paused_from === "writing") ? writing : null;

  const sum = (pick: (a: Assignment) => number) => assignments.reduce((n, a) => n + pick(a), 0);
  const totalTarget = sum((a) => a.target);
  const totalWritten = sum((a) => a.written);
  const accepted = sum((a) => a.accepted);
  const flagged = sum((a) => a.flagged);
  const offTopic = sum((a) => a.off_topic);
  const topicsMet = assignments.filter((a) => a.written >= a.target).length;
  const overTarget = assignments.filter((a) => a.written > a.target);
  const verificationStarted = !!sprint.verification_started_at;

  const editableTopics = sprint.status === "setup" || sprint.status === "writing";
  const drawn = counts.ci > counts.missing;
  const readyToVerify = counts.written > 0 && counts.missing === 0;
  const grounderIds = new Set(grounders.map((g) => g.id));
  const teamIds = new Set(team.map((m) => m.id));
  const writerIds = new Set(assignments.map((a) => a.annotator_id));
  // Anyone but this sprint's grounders can be given a topic here.
  const assignable = annotators.filter((p) => !grounderIds.has(p.id));
  const addableGrounders = annotators.filter((p) => !writerIds.has(p.id) && !grounderIds.has(p.id));
  const op = (name: string) => <input type="hidden" name="op" value={name} />;
  const hidden = <input type="hidden" name="sprint_id" value={id} />;

  // Topics grouped by type, in the taxonomy's order (sprintAssignments already sorts them).
  const groups: { code: string; name: string; rows: Assignment[] }[] = [];
  for (const a of assignments) {
    const last = groups.at(-1);
    // An expert's open topic has no type: they all go in one group.
    const code = a.category_code ?? "*";
    if (last?.code === code) last.rows.push(a);
    else groups.push({ code, name: a.category_name ?? "Any type", rows: [a] });
  }

  // Everyone taking part: writers, the grounding team and grounders.
  type Person = { id: string; name: string; topics: number; written: number; target: number; checkerOn: number; grounder: boolean; onTeam: boolean };
  const people = new Map<string, Person>();
  const person = (pid: string, name: string) => {
    if (!people.has(pid)) {
      people.set(pid, { id: pid, name, topics: 0, written: 0, target: 0, checkerOn: 0, grounder: grounderIds.has(pid), onTeam: teamIds.has(pid) });
    }
    return people.get(pid)!;
  };
  for (const a of assignments) {
    const p = person(a.annotator_id, a.annotator_name);
    p.topics += 1;
    p.written += a.written;
    p.target += a.target;
  }
  for (const m of team) person(m.id, m.display_name).checkerOn = m.questions;
  for (const g of grounders) person(g.id, g.display_name);
  const everyone = [...people.values()].sort((a, b) => Number(a.grounder) - Number(b.grounder) || a.name.localeCompare(b.name));
  const teamEditable = sprint.status !== "closed";
  const loadOf = new Map(checkerLoad.map((l) => [l.checker_id, l]));

  const deadlineCard =
    sprint.status === "setup" || sprint.status === "writing" || sprint.paused_from === "writing" ? (
      <Countdown label="Writing deadline" deadline={iso(sprint.writing_deadline)} endedAt={iso(sprint.writing_ended_at ?? sprint.verification_started_at)} endedLabel="writing ended" />
    ) : (
      <Countdown label="Checking deadline" deadline={iso(sprint.checking_deadline)} endedAt={iso(sprint.closed_at)} endedLabel="sprint closed" />
    );

  return (
    <div className="space-y-6">
      <SprintHeader sprint={sprint} sprints={sprints} tab="manage" />

      <StageTrack sprint={sprint} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Questions written"
          value={<>{totalWritten}<span className="text-base font-normal text-muted"> / {totalTarget}</span></>}
          sub={
            <>
              {pct(totalWritten, totalTarget)} of target
              {overTarget.length > 0 && <span className="text-amber-700 dark:text-amber-400"> · {overTarget.length} topic{overTarget.length === 1 ? "" : "s"} over</span>}
            </>
          }
        />
        <Stat
          label={expert ? "Experts done" : "Topics"}
          value={<>{topicsMet}<span className="text-base font-normal text-muted"> / {assignments.length}{expert ? "" : " met"}</span></>}
          sub={`${writerIds.size} writer${writerIds.size === 1 ? "" : "s"} · ${grounders.length} grounder${grounders.length === 1 ? "" : "s"}`}
        />
        {verificationStarted ? (
          <Stat
            label="Checks done"
            value={<>{counts.checks_done}<span className="text-base font-normal text-muted"> / {counts.checks_total}</span></>}
            sub={
              <>
                <span className="text-emerald-700 dark:text-emerald-400">{accepted} accepted</span> ·{" "}
                <span className={flagged ? "text-red-600 dark:text-red-400" : ""}>{flagged} flagged</span>
              </>
            }
          />
        ) : (
          <Stat
            label="Checkers"
            value={counts.ci === 0 ? "—" : <>{counts.ci - counts.missing}<span className="text-base font-normal text-muted"> / {counts.ci}</span></>}
            sub={counts.ci === 0 ? (counts.written > 0 ? "Every written question is V" : "No C or I questions yet") : counts.missing === 0 ? "Every C and I question has two" : drawn ? `${counts.missing} still need checkers` : `Team of ${team.length} · not drawn yet`}
          />
        )}
        {deadlineCard}
      </div>

      {verificationStarted && <Agreement a={agreement} />}

      {sprint.status !== "closed" && (
        <details className={card}>
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Set deadlines</summary>
          <div className="space-y-2 border-t border-line p-4">
            <DeadlineForm sprintId={sprint.id} writing={iso(sprint.writing_deadline)} checking={iso(sprint.checking_deadline)} />
            <p className="text-xs text-muted">
              Times are in your time zone. Leave one empty to clear it. Annotators see the deadline for the stage they&apos;re in on their home page.
            </p>
          </div>
        </details>
      )}

      {/* What to do next, by stage */}
      <section className={`${card} space-y-3 p-5`}>
        {sprint.status === "setup" && (
          <>
            <h2 className="font-medium">Next: {expert ? "add the experts" : "assign topics"}, then start writing</h2>
            <p className="text-sm text-muted">
              Annotators see nothing until writing starts.
              {expert && " Starting writing also freezes how each model has done on each type so far, which sets what fooling it there is worth."}
              {blocker && <> “{blocker.name}” is still being written: start its verification or pause it first.</>}
            </p>
            <ActionForm action={sprintOpAction}>
              {hidden}{op("start_writing")}
              <SubmitButton className={button} pending="Starting…" confirm={expert ? "Start writing? Experts will see the sprint, and each model's record so far is frozen for scoring." : "Start writing? Annotators will see their topics."}><PenLine className={icon} aria-hidden="true" /> Start writing</SubmitButton>
            </ActionForm>
          </>
        )}
        {sprint.status === "writing" && (
          <>
            <h2 className="font-medium">Writing — {totalWritten} of {totalTarget} questions</h2>
            <Progress value={totalWritten} max={totalTarget} />
            {sprint.writing_ended_at ? (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-background p-3 text-sm">
                <p className="min-w-48 flex-1">
                  <Square className={`${icon} mr-1 inline text-red-500`} aria-hidden="true" />
                  Writing stopped {sprint.writing_ended_at.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{" "}
                  with <b>{sprint.writing_ended_count}</b> question{sprint.writing_ended_count === 1 ? "" : "s"} written. Setters can&apos;t write
                  or change written questions now.
                </p>
                <ActionForm action={sprintOpAction}>
                  {hidden}{op("reopen_writing")}
                  <SubmitButton className={buttonSecondary} pending="Reopening…" confirm="Reopen writing? Setters can write and edit again until you stop it or start verification.">
                    <RotateCcw className={icon} aria-hidden="true" /> Reopen writing
                  </SubmitButton>
                </ActionForm>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-background p-3 text-sm">
                <p className="min-w-48 flex-1 text-muted">
                  Stop writing at any time, however many questions are in. You can still set up checking afterwards.
                </p>
                <ActionForm action={sprintOpAction}>
                  {hidden}{op("stop_writing")}
                  <SubmitButton
                    className={buttonSecondary}
                    pending="Stopping…"
                    confirm={`Stop writing now with ${totalWritten} of ${totalTarget} questions written? Setters can't write or edit until you reopen it.`}
                  >
                    <Square className={icon} aria-hidden="true" /> Stop writing
                  </SubmitButton>
                </ActionForm>
              </div>
            )}
            <Help lead="When writing is done: pick the grounding team below, assign checkers, then start verification.">
              <p>
                Each C and I question gets two checkers from the team at random, never its own setter. Check and change them on the{" "}
                <Link href={`/admin/sprints/${id}/grounding`} className="underline">Checkers</Link> tab, then start verification. Starting
                verification stops writing too, if it hasn&apos;t been already.
              </p>
            </Help>
            {counts.stale > 0 && (
              <ActionForm action={sprintOpAction} className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                {hidden}{op("sync_verifiability")}
                <p>
                  <b>{counts.stale}</b> written question{counts.stale === 1 ? " has" : "s have"} a different V/C/I from {counts.stale === 1 ? "its" : "their"}{" "}
                  subtype on the Taxonomy page. A question keeps the setting its subtype had when it was written, so changing a subtype later
                  doesn&apos;t reach it. Update them before assigning checkers: V questions aren&apos;t checked.
                </p>
                <SubmitButton
                  className={buttonSecondary}
                  pending="Updating…"
                  confirm={`Give ${counts.stale} question${counts.stale === 1 ? "" : "s"} their subtype's current V/C/I? Each change is kept in the question's history.`}
                >
                  Update {counts.stale} to match the taxonomy
                </SubmitButton>
              </ActionForm>
            )}
            {counts.written > 0 && counts.ci === 0 && counts.stale === 0 && (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                Every written question is V, so there&apos;s nothing to assign: V questions are accepted on the setter&apos;s answer. If some
                subtypes should be C or I, change them on the <Link href="/admin/taxonomy" className="underline">Taxonomy</Link> page, then update
                the questions here.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <ActionForm action={sprintOpAction}>
                {hidden}{op("draw")}
                <SubmitButton
                  className={drawn ? buttonSecondary : button}
                  pending="Assigning…"
                  confirm={drawn ? "Reassign every question at random? The checkers picked so far, including your changes, are replaced." : undefined}
                >
                  <Shuffle className={icon} aria-hidden="true" /> {drawn ? "Reassign all at random" : "Assign questions at random"}
                </SubmitButton>
              </ActionForm>
              {drawn && counts.missing > 0 && (
                <ActionForm action={sprintOpAction}>
                  {hidden}{op("draw_missing")}
                  <SubmitButton className={button} pending="Assigning…"><UserPlus className={icon} aria-hidden="true" /> Fill in missing ({counts.missing})</SubmitButton>
                </ActionForm>
              )}
              {drawn && <Link href={`/admin/sprints/${id}/grounding`} className={buttonSecondary}><Users className={icon} aria-hidden="true" /> Review and edit checkers</Link>}
              {readyToVerify && (
                <ActionForm action={sprintOpAction}>
                  {hidden}{op("start_verification")}
                  <SubmitButton
                    className={button}
                    pending="Starting…"
                    confirm={`Start verification? ${sprint.writing_ended_at ? "" : "Writing locks and "}${counts.written} questions go to their checkers.${!sprint.writing_ended_at && topicsMet < assignments.length ? " Targets aren't all met yet." : ""}`}
                  >
                    <Play className={icon} aria-hidden="true" /> Start verification
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
          </>
        )}
        {sprint.status === "verifying" && (
          <>
            <h2 className="font-medium">Verifying — {counts.checks_done} of {counts.checks_total} checks done</h2>
            <Progress value={counts.checks_done} max={counts.checks_total} />
            <Help label="Bringing in a new checker">
              <p>
                Add them to the grounding team below, then give them questions on the{" "}
                <Link href={`/admin/sprints/${id}/grounding`} className="underline">Checkers</Link> tab. A check the old checker hasn&apos;t
                answered yet moves to them.
              </p>
            </Help>
            <div className="flex flex-wrap gap-2">
              <Link href={`/admin/sprints/${id}/grounding`} className={buttonSecondary}>Checkers</Link>
              <ActionForm action={sprintOpAction}>
                {hidden}{op("sample")}
                <SubmitButton className={buttonSecondary} pending="Drawing…">{counts.sample ? `Redraw model sample (${counts.sample})` : "Draw model-check sample"}</SubmitButton>
              </ActionForm>
              {counts.sample > 0 && <Link href={`/admin/models/check?sprint=${id}`} className={buttonSecondary}>Open model check</Link>}
              <ActionForm action={sprintOpAction}>
                {hidden}{op("close")}
                <SubmitButton className={buttonDanger} pending="Closing…" confirm="Close this sprint? Unfinished checks stay unfinished.">Close sprint</SubmitButton>
              </ActionForm>
            </div>
          </>
        )}
        {sprint.status === "paused" && (
          <>
            <h2 className="font-medium">
              Paused during {sprint.paused_from}
              {sprint.paused_at && <span className="font-normal text-muted"> since {sprint.paused_at.toLocaleString()}</span>}
            </h2>
            <p className="text-sm text-muted">
              Annotators can&apos;t see this sprint, write or check in it while it&apos;s paused. Resume it from Sprint settings
              below{sprint.paused_from === "writing" && " once no other sprint is being written"}.
              {sprint.paused_from === "verifying" && " You can also close it without resuming."}
            </p>
            {sprint.paused_from === "verifying" && (
              <ActionForm action={sprintOpAction}>
                {hidden}{op("close")}
                <SubmitButton className={buttonDanger} pending="Closing…" confirm="Close this sprint without resuming it? Unfinished checks stay unfinished.">Close sprint</SubmitButton>
              </ActionForm>
            )}
          </>
        )}
        {sprint.status === "closed" && (
          <>
            <h2 className="font-medium">Closed {sprint.closed_at?.toLocaleDateString()}</h2>
            <div className="flex flex-wrap gap-2">
              <ActionForm action={sprintOpAction}>
                {hidden}{op("sample")}
                <SubmitButton className={buttonSecondary} pending="Drawing…">{counts.sample ? `Redraw model sample (${counts.sample})` : "Draw model-check sample"}</SubmitButton>
              </ActionForm>
              <Link href={`/admin/export?sprint=${id}`} className={buttonSecondary}>Export</Link>
            </div>
          </>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">{expert ? "Experts" : "Topics"}</h2>
          <span className="text-xs text-muted">
            {expert
              ? `${assignments.length} expert${assignments.length === 1 ? "" : "s"}, ${sprint.expert_quota} question${sprint.expert_quota === 1 ? "" : "s"} each, on any type`
              : `${assignments.length} topic${assignments.length === 1 ? "" : "s"} in ${groups.length} type${groups.length === 1 ? "" : "s"}`}
          </span>
        </div>
        {offTopic > 0 && (
          <Notice tone="warn">
            {offTopic} question{offTopic === 1 ? " was" : "s were"} moved to a subtype its setter has no topic on in this sprint, so{" "}
            {offTopic === 1 ? "it still counts" : "they still count"} toward the old topic (marked below). Give the setter a topic on that
            subtype and move {offTopic === 1 ? "it" : "them"} again to re-file.
          </Notice>
        )}
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>{expert ? "Writes on" : "Topic"}</th>
                <th className={th}>{expert ? "Expert" : "Annotator"}</th>
                <th className={th}>Written</th>
                <th className={th}>Outcome</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {assignments.length === 0 && <tr><td className={`${td} text-muted`} colSpan={5}>{expert ? "No experts added yet." : "No topics assigned yet."}</td></tr>}
              {groups.map((g) => {
                const written = g.rows.reduce((n, a) => n + a.written, 0);
                const target = g.rows.reduce((n, a) => n + a.target, 0);
                return [
                  <tr key={`type-${g.code}`} className="bg-background/60">
                    <td className="border-t border-line px-3 py-2" colSpan={2}>
                      <span className="font-medium">{g.code === "*" ? g.name : `${g.code}. ${g.name}`}</span>
                    </td>
                    <td className="border-t border-line px-3 py-2" colSpan={3}>
                      <div className="flex max-w-56 items-center gap-2">
                        <TargetBar value={written} max={target} />
                        <span className="shrink-0 text-xs text-muted tabular-nums">{written}/{target}</span>
                      </div>
                    </td>
                  </tr>,
                  ...g.rows.map((a) => (
                    <tr key={a.id}>
                      <td className={`${td} pl-6`}>
                        {a.subtype_id ? (
                          <><span className="text-muted tabular-nums">{a.subtype_code}</span> {a.subtype_name}</>
                        ) : a.category_code ? (
                          <span className="text-muted">Whole type ({a.category_code})</span>
                        ) : (
                          <span className="text-muted">Any subtype but descriptions</span>
                        )}
                        {a.off_topic > 0 && (
                          <span className="ml-1.5 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 text-xs text-amber-700 dark:text-amber-400">
                            {a.off_topic} on another subtype
                          </span>
                        )}
                      </td>
                      <td className={`${td} whitespace-nowrap`}>{a.annotator_name}</td>
                      <td className={`${td} w-52`}>
                        <div className="flex items-center gap-2">
                          <TargetBar value={a.written} max={a.target} />
                          {editableTopics && !expert ? (
                            <ActionForm action={sprintOpAction} className="flex items-center gap-1">
                              {hidden}{op("target")}
                              <input type="hidden" name="assignment_id" value={a.id} />
                              <span className="text-xs tabular-nums">{a.written}/</span>
                              <input name="target" type="number" min={1} defaultValue={a.target} className="w-14 rounded border border-line bg-background px-1 text-xs" aria-label="Target" />
                              <SubmitButton className="text-xs text-accent" pending="…">Set</SubmitButton>
                            </ActionForm>
                          ) : (
                            <span className="shrink-0 text-xs tabular-nums">{a.written}/{a.target}</span>
                          )}
                        </div>
                        {a.written > a.target && (
                          <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">{a.written - a.target} over target</div>
                        )}
                      </td>
                      <td className={td}>
                        {verificationStarted ? <Outcome a={a} /> : <span className="text-xs text-muted">Not checked yet</span>}
                      </td>
                      <td className={td}>
                        {editableTopics && a.written === 0 && (
                          <ActionForm action={sprintOpAction}>
                            {hidden}{op("remove")}
                            <input type="hidden" name="assignment_id" value={a.id} />
                            <SubmitButton className="text-xs text-red-600" pending="…">Remove</SubmitButton>
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>

        {editableTopics && (
          assignable.length === 0 ? (
            <Notice>Create annotator accounts first, on the <Link href="/admin/annotators" className="underline">Annotators</Link> page.</Notice>
          ) : (
            expert ? (
              <ActionForm action={addAssignmentAction} className={`${card} grid gap-3 p-5 sm:grid-cols-[1fr_auto] sm:items-end`}>
                {hidden}
                <input type="hidden" name="topic" value="open" />
                <div>
                  <label className={label} htmlFor="annotator_id">Add an expert</label>
                  <select id="annotator_id" name="annotator_id" className={select} required>
                    {assignable.filter((p) => !writerIds.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
                  </select>
                </div>
                <SubmitButton pending="Adding…"><UserPlus className={icon} aria-hidden="true" /> Add</SubmitButton>
              </ActionForm>
            ) : (
            <ActionForm action={addAssignmentAction} className={`${card} grid gap-3 p-5 sm:grid-cols-[1fr_2fr_7rem_auto] sm:items-end`}>
              {hidden}
              <div>
                <label className={label} htmlFor="annotator_id">Annotator</label>
                <select id="annotator_id" name="annotator_id" className={select} required>
                  {assignable.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="topic">Topic</label>
                <select id="topic" name="topic" className={select} required>
                  {taxonomy.map((c) => (
                    <optgroup key={c.id} label={`${c.code}. ${c.name}`}>
                      <option value={`c:${c.id}`}>Whole type {c.code} ({c.subtypes.length} subtypes)</option>
                      {c.subtypes.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.code} {s.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="target">Target</label>
                <input id="target" name="target" type="number" min={1} defaultValue={20} className={input} required />
              </div>
              <SubmitButton pending="Adding…">Assign</SubmitButton>
            </ActionForm>
            )
          )
        )}
      </section>

      {expert && <Baseline sprint={sprint} rows={baseline} />}

      <section className="space-y-3">
        <div>
          <h2 className="font-medium">Grounding team</h2>
          <Help lead="The people who check this sprint's C and I questions.">
            <p>
              Anyone can be on it, writers included: nobody is ever given their own questions to check.{" "}
              {sprint.status === "writing" && "Taking someone off the team before verification takes them off the questions they had."}
              {(sprint.status === "verifying" || sprint.paused_from === "verifying") && "Someone with checks still to answer can't be taken off: give those questions to someone else first."}
            </p>
          </Help>
        </div>
        <ActionForm action={sprintOpAction} className={`${card} space-y-3 p-5`}>
          {hidden}{op("set_team")}
          {annotators.length === 0 ? (
            <p className="text-sm text-muted">No active annotators yet.</p>
          ) : (
            <TeamPicker
              disabled={!teamEditable}
              people={annotators.map((p) => {
                const who = people.get(p.id);
                const note = grounderIds.has(p.id) ? "grounder" : who?.topics ? `writes ${who.topics} topic${who.topics === 1 ? "" : "s"}` : undefined;
                return { id: p.id, name: p.display_name, checked: teamIds.has(p.id), note };
              })}
            />
          )}
          {teamEditable && (
            <div className="flex items-center gap-3">
              <SubmitButton pending="Saving…"><Save className={icon} aria-hidden="true" /> Save team</SubmitButton>
              <span className="text-xs text-muted">{team.length} on the team</span>
            </div>
          )}
        </ActionForm>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-medium">People</h2>
          <Help lead="Everyone writing or checking in this sprint.">
            <p>
              Grounders only check: they can&apos;t be given a topic here and don&apos;t see the Write page while this sprint is live. Add
              one at any stage, even during verification: they join the grounding team.
            </p>
          </Help>
        </div>
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Name</th>
                <th className={th}>Writing</th>
                <th className={th}>Checking</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {everyone.length === 0 && <tr><td className={`${td} text-muted`} colSpan={4}>No one in this sprint yet.</td></tr>}
              {everyone.map((p) => {
                const load = loadOf.get(p.id);
                return (
                  <tr key={p.id}>
                    <td className={`${td} whitespace-nowrap`}>
                      <Link href={`/admin/annotators/${p.id}?sprint=${id}`} className="font-medium hover:underline">{p.name}</Link>
                      {p.grounder && <span className="ml-1.5 rounded border border-line px-1.5 text-xs text-muted">grounder</span>}
                      {p.onTeam && !p.grounder && <span className="ml-1.5 rounded border border-line px-1.5 text-xs text-muted">team</span>}
                    </td>
                    <td className={`${td} w-64`}>
                      {p.topics > 0 ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <TargetBar value={p.written} max={p.target} />
                            <span className="shrink-0 text-xs tabular-nums">{p.written}/{p.target}</span>
                          </div>
                          <div className="text-xs text-muted">{p.topics} topic{p.topics === 1 ? "" : "s"}</div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                    <td className={`${td} w-64`}>
                      {load ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Progress value={load.done} max={load.total} />
                            <span className="shrink-0 text-xs tabular-nums">{load.done}/{load.total}</span>
                          </div>
                          <div className="text-xs text-muted">checker on {p.checkerOn} question{p.checkerOn === 1 ? "" : "s"}</div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted">
                          {p.checkerOn > 0 ? `checker on ${p.checkerOn} question${p.checkerOn === 1 ? "" : "s"}` : p.onTeam ? "on the team, no questions yet" : "—"}
                        </span>
                      )}
                    </td>
                    <td className={`${td} text-right`}>
                      {p.grounder && sprint.status !== "closed" && (
                        <ActionForm action={sprintOpAction}>
                          {hidden}{op("remove_grounder")}
                          <input type="hidden" name="user_id" value={p.id} />
                          <SubmitButton className="text-xs text-red-600" pending="…">Remove</SubmitButton>
                        </ActionForm>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {sprint.status !== "closed" && addableGrounders.length > 0 && (
          <ActionForm action={sprintOpAction} className={`${card} flex flex-wrap items-end gap-3 p-5`}>
            {hidden}{op("add_grounder")}
            <div className="min-w-48 flex-1">
              <label className={label} htmlFor="grounder_id">Add a grounder</label>
              <select id="grounder_id" name="user_id" className={select} required>
                {addableGrounders.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
              </select>
            </div>
            <SubmitButton pending="Adding…">Add as grounder</SubmitButton>
          </ActionForm>
        )}
      </section>

      <details className={card} open={sprint.status === "paused"}>
        <summary className="cursor-pointer p-4 text-sm font-medium">Sprint settings</summary>
        {(sprint.status === "writing" || sprint.status === "verifying") && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line p-4">
            <p className="min-w-48 flex-1 text-sm text-muted">
              Pause to put this sprint on hold. Annotators can&apos;t see, write or check in a paused sprint. Resuming puts it
              back in {sprint.status}.
              {sprint.status === "verifying"
                ? " Other sprints can be written or verified while this one is being verified, so you don't need to pause it for them."
                : " Only one sprint is written at a time, so pause this one to write another."}
            </p>
            <ActionForm action={sprintOpAction}>
              {hidden}{op("pause")}
              <SubmitButton
                className={buttonSecondary}
                pending="Pausing…"
                confirm={`Pause this sprint? Annotators stop seeing it until you resume it, and ${sprint.status} stops for now.`}
              >
                Pause sprint
              </SubmitButton>
            </ActionForm>
          </div>
        )}
        {sprint.status === "paused" && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line p-4">
            <p className="min-w-48 flex-1 text-sm text-muted">
              {blocker
                ? <>“{blocker.name}” is being written. Start its verification or pause it first: only one sprint is written at a time.</>
                : <>Resuming puts this sprint back in {sprint.paused_from}, and annotators see it again.</>}
            </p>
            <ActionForm action={sprintOpAction}>
              {hidden}{op("resume")}
              <SubmitButton className={button} pending="Resuming…" confirm={`Resume this sprint? It goes back to ${sprint.paused_from}.`}>
                Resume sprint
              </SubmitButton>
            </ActionForm>
          </div>
        )}
        <ActionForm action={updateSprintAction} className="grid gap-3 border-t border-line p-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
          {hidden}
          <div>
            <label className={label}>Name</label>
            <input name="name" defaultValue={sprint.name} className={input} />
          </div>
          {expert ? (
            <div>
              <label className={label}>Questions per expert</label>
              <input name="quota" type="number" min={1} max={100} defaultValue={sprint.expert_quota ?? 5} className={input} />
            </div>
          ) : (
            <div>
              <label className={label}>Model-check sample %</label>
              <input name="sample_pct" type="number" min={1} max={100} defaultValue={sprint.model_sample_pct} className={input} />
            </div>
          )}
          <SubmitButton>Save</SubmitButton>
        </ActionForm>
      </details>
    </div>
  );
}

/**
 * An expert sprint's price list: what fooling each model on each type is worth, from
 * how it had done there before writing started (frozen then).
 */
function Baseline({ sprint, rows }: { sprint: Sprint; rows: BaselineRow[] }) {
  const accuracy = expertAccuracy(rows);
  const models = [...new Map(rows.map((r) => [r.model_id, r.model])).entries()];
  const types = [...new Map(rows.map((r) => [r.category_id, `${r.category_code}. ${r.category_name}`])).entries()];
  const cell = new Map(rows.map((r) => [`${r.model_id}:${r.category_id}`, r]));
  const worth = (m: number, c: number) => Math.round(EXPERT.pointsPerModel * accuracy(m, c) * 10) / 10;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">What fooling a model is worth</h2>
        <span className="text-xs text-muted">
          {sprint.writing_started_at ? `Frozen ${sprint.writing_started_at.toLocaleString()}` : "Frozen when writing starts"}
        </span>
      </div>
      <Help label="How the points work">
        <p>
          Points for each model an accepted question fools: {EXPERT.pointsPerModel} × that model&apos;s accuracy on the type in earlier
          sprints, leaning on its overall accuracy where it had answered few. Types and models not listed are worth the model&apos;s
          overall accuracy (or the full {EXPERT.pointsPerModel} with no record at all).
        </p>
      </Help>
      {!sprint.writing_started_at ? null : rows.length === 0 ? (
        <Notice>No model had answered an accepted question when writing started, so every model fooled is worth the full {EXPERT.pointsPerModel} points.</Notice>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Type</th>
                {models.map(([id, name]) => <th key={id} className={`${th} text-right`}>{name}</th>)}
              </tr>
            </thead>
            <tbody>
              {types.map(([c, name]) => (
                <tr key={c}>
                  <td className={`${td} whitespace-nowrap`}>{name}</td>
                  {models.map(([m]) => {
                    const r = cell.get(`${m}:${c}`);
                    return (
                      <td key={m} className={`${td} text-right tabular-nums`} title={r ? `Right on ${r.correct} of ${r.answered} before the sprint` : "No answers on this type before the sprint"}>
                        {worth(m, c)}
                        {!r && <span className="text-muted">*</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
