import Link from "next/link";
import { notFound } from "next/navigation";
import { adminStatement } from "@/server/adminPages";
import { groupLabel } from "@/server/baseline";
import { FLAG_LABEL, type FlagReason } from "@/server/engine";
import { buildPrompt, listModelsFrom, listModelsSql, newOrder } from "@/server/models";
import { imageSrc } from "@/server/storage";
import { questionDetailFrom, questionDetailParts } from "@/server/stats";
import { taxonomySql, type Category } from "@/server/taxonomy";
import { adminAnswerAction, deleteQuestionAction, manualModelAnswerAction, moveQuestionAction, runModelAction } from "../../../actions/admin";
import { PageHeader, StatusBadge, TypeBadge, VBadge } from "../../../ui/components";
import SubmitButton from "../../../ui/SubmitButton";
import CopyQuestion from "../../../ui/CopyQuestion";
import { questionText } from "../../../ui/questionText";
import ZoomImage from "../../../ui/ZoomImage";
import { buttonDanger, buttonSecondary, card, input, select, td, th } from "../../../ui/styles";

const summary = "flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden";
const chip = "rounded border px-1.5 py-0.5 text-xs";
import ActionForm from "../../ActionForm";
import ReviewPanel from "./ReviewPanel";
import TraceSection from "./TraceSection";
import StarButton from "../StarButton";

// Server actions started from this page may wait on a slow model.
export const maxDuration = 300;

const ROLE = { v: "Checker", c: "Blind checker", second: "Second", third: "Third" } as Record<string, string>;
const JUDGMENT: Record<string, string> = {
  same: "Same as the setter's",
  setter_mistake: "Setter made a mistake",
  misread: "I misread it",
  agree: "Agrees with the setter",
  disagree: "Disagrees",
  all_agree: "All three agree",
  not_all_agree: "Not all three agree",
};
const ODD = { setter: "the setter's", second: "the second checker's", mine: "their own" } as Record<string, string>;
const LETTERS = "ABCDE";

function seconds(from: Date | null, to: Date | null): string {
  if (!from || !to) return "—";
  return `${Math.round((to.getTime() - from.getTime()) / 1000)}s`;
}

export default async function AdminQuestionPage({ params, searchParams }: PageProps<"/admin/questions/[id]">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  // One statement: the admin check, the sprint scope and every read (see server/adminPages).
  const { rows } = await adminStatement({
    ...questionDetailParts(id),
    models: listModelsSql({ activeOnly: true }),
    taxonomy: taxonomySql(),
  });
  const q = questionDetailFrom(rows);
  const models = listModelsFrom(rows.models as Parameters<typeof listModelsFrom>[0]);
  const taxonomy = rows.taxonomy as Category[];
  if (!q) notFound();

  const optionText = (choice: string | null, note: string | null) => {
    if (choice === null) return <span className="text-muted">not answered yet</span>;
    if (choice === "none") return <>None of these — <i>&ldquo;{note}&rdquo;</i></>;
    if (choice === "cant_tell") return <>Can&apos;t tell — <i>&ldquo;{note}&rdquo;</i></>;
    if (choice === "typed") return <>&ldquo;{note}&rdquo;</>;
    const option = q.options.find((o) => o.id === choice);
    return (
      <span className={choice === q.correct_option ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}>
        {option?.text ?? choice}
      </span>
    );
  };

  // The admin answers blind first: until then, nothing on the page gives away the
  // setter's answer (or the checkers', models' and baseliners', which point at it).
  const answered = q.admin_choice !== null;
  const open = q.question_type === "description";
  const adminChoiceText =
    q.admin_choice === "none" ? "None of these is correct"
    : q.admin_choice === "cant_tell" ? "Can't tell from the image"
    : q.admin_choice === "typed" ? q.admin_note_answer
    : q.options.find((o) => o.id === q.admin_choice)?.text ?? q.admin_choice;
  const setterAnswer = q.options.find((o) => o.id === q.correct_option)?.text ?? "";
  const hiddenUntilAnswered = <p className="p-4 text-sm text-muted">Shown once you&apos;ve answered the question above.</p>;

  const copyText = questionText(q.question_type, q.prompt, q.options.map((o) => o.text));

  const manualOrder = newOrder(q.options);
  const manualPrompt = buildPrompt(q.prompt, q.options, manualOrder, q.marks.length > 0);
  const latest = new Map<string, (typeof q.modelAnswers)[number]>();
  for (const a of q.modelAnswers) if (!latest.has(a.model)) latest.set(a.model, a);
  const picks = [...latest.values()].filter((a) => !a.error && a.chosen_option !== null);
  const fooled = picks.filter((a) => a.chosen_option !== q.correct_option);

  // Which models picked each option, shown under the options once the admin has answered.
  const pickedBy = new Map<string, string[]>();
  for (const a of picks) pickedBy.set(a.chosen_option!, [...(pickedBy.get(a.chosen_option!) ?? []), a.model]);
  const noAnswer = [...latest.values()].filter((a) => a.error || a.chosen_option === null);

  const modelTable = (
    <ul className="divide-y divide-line rounded-md border border-line text-sm">
      {[...latest.values()].map((a) => (
        <li key={a.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2">
          <span className="w-5 shrink-0 text-center" aria-hidden="true">
            {a.error || a.chosen_option === null ? <span className="text-amber-600">!</span> : a.chosen_option === q.correct_option ? <span className="text-emerald-600">✓</span> : <span className="text-red-600">✗</span>}
          </span>
          <b className="min-w-[9rem]">{a.model}</b>
          <span className="flex-1">{a.error ? <span className="text-red-600 dark:text-red-400">{a.error}</span> : optionText(a.chosen_option, null)}</span>
          <span className="text-xs text-muted">{a.source} · {a.created_at.toLocaleString()}</span>
          {a.raw_output && (
            <details className="w-full pl-8">
              <summary className="cursor-pointer text-xs text-muted">Full reply</summary>
              <pre className="mt-1 whitespace-pre-wrap text-xs">{a.raw_output}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );

  const baselineRight = q.baselineAnswers.filter((a) => a.chosen_option === q.correct_option).length;
  const baselineTable = (
    <table className="w-full text-sm">
      <thead>
        <tr>
          <th className={th}>Baseliner</th>
          <th className={th}>Answer</th>
          <th className={`${th} text-right`}>Time</th>
        </tr>
      </thead>
      <tbody>
        {q.baselineAnswers.map((a) => (
          <tr key={a.user_id}>
            <td className={td}>
              <Link href={`/admin/baseline/${a.user_id}`} className="hover:underline">{a.name}</Link>
              <div className="text-xs text-muted">{groupLabel(a.grp)}</div>
            </td>
            <td className={td}>
              <span aria-label={a.chosen_option === q.correct_option ? "Right" : "Wrong"} className={`mr-2 ${a.chosen_option === q.correct_option ? "text-emerald-600" : "text-red-600"}`}>
                {a.chosen_option === q.correct_option ? "✓" : "✗"}
              </span>
              {optionText(a.chosen_option, null)}
            </td>
            <td className={`${td} text-right text-xs tabular-nums text-muted`} title={a.answered_at.toLocaleString()}>{seconds(a.shown_at, a.answered_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const fooledLine = picks.length > 0 && (
    <span className={`rounded-full border px-2 py-0.5 text-xs ${fooled.length * 2 >= picks.length ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" : "border-line text-muted"}`}>
      Fooled {fooled.length} of {picks.length} model{picks.length === 1 ? "" : "s"}
    </span>
  );

  const moveForm = (
    <ActionForm action={moveQuestionAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="question_id" value={q.id} />
      <select name="subtype_id" defaultValue={q.uncategorised ? "" : q.subtype_id} required className={`${select} max-w-md flex-1`} aria-label="Subtype">
        <option value="" disabled>Pick a subtype</option>
        {taxonomy.filter((c) => !c.system).map((c) => (
          <optgroup key={c.id} label={`${c.code}. ${c.name}`}>
            {c.subtypes.map((s) => <option key={s.id} value={s.id}>{s.code} {s.name} ({s.verifiability})</option>)}
          </optgroup>
        ))}
      </select>
      <SubmitButton className={buttonSecondary}>Move</SubmitButton>
      <p className="w-full text-xs text-muted">
        It gets a new code for that subtype.{" "}
        {q.status === "written"
          ? "It takes the new subtype's verifiability."
          : `It keeps the verifiability it was checked under (${q.verifiability}).`}{" "}
        It keeps its question type; the setter&apos;s next edit gives it the new subtype&apos;s.
      </p>
    </ActionForm>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <ZoomImage src={imageSrc(q.image)} alt="Traffic scene" marks={q.marks} />
        <CopyQuestion src={imageSrc(q.image)} text={copyText} marks={q.marks} />
        {q.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {q.tags.map((t) => (
              <span key={`${t.group}/${t.tag}`} className="rounded-full border border-line px-2 py-0.5 text-xs" title={t.group}>{t.tag}</span>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-5">
        <div className="relative pr-9">
          <StarButton questionId={q.id} starred={q.starred} note={q.star_note} className="absolute right-0 top-0" />
          <PageHeader
            title={`Question ${q.code}`}
            sub={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={q.status} /> <VBadge v={q.verifiability} long /> <TypeBadge type={q.question_type} long /> {q.subtype} · by{" "}
                <Link href={`/admin/annotators/${q.author_id}`} className="hover:underline">{q.author_name}</Link> ·{" "}
                <Link href={`/admin/sprints/${q.sprint_id}`} className="hover:underline">{q.sprint_name}</Link>
              </span>
            }
          />
        </div>

        {q.uncategorised && (
          <section className={`${card} space-y-3 border-amber-500/40 p-5`}>
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Uncategorised{q.former_subtype && <> — its subtype {q.former_subtype} was deleted</>}. File it under a subtype.
            </p>
            {moveForm}
          </section>
        )}

        {/* The question, the admin's blind answer, then the decision on it. */}
        <section className={card}>
          <div className="space-y-3 p-5">
            <div className="flex flex-wrap items-start gap-2">
              <p className="flex-1 text-base">{q.prompt}</p>
              {answered && fooledLine}
            </div>
            {answered && open ? (
              <div className="space-y-1.5 text-sm">
                <div className="rounded-md border border-emerald-500/50 bg-emerald-500/10 px-3 py-1.5">
                  <div className="text-xs text-emerald-700 dark:text-emerald-400">Setter&apos;s answer</div>
                  {setterAnswer}
                </div>
                <div className="rounded-md border border-line px-3 py-1.5">
                  <div className="text-xs text-muted">Your answer</div>
                  {adminChoiceText}
                </div>
              </div>
            ) : !answered && open ? (
              <ActionForm action={adminAnswerAction} className="space-y-1.5">
                <input type="hidden" name="question_id" value={q.id} />
                <textarea name="answer" rows={3} className={input} placeholder="Your answer, in your own words" aria-label="Your answer" />
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <SubmitButton name="choice" value="typed" pending="Saving…">Answer and show the setter&apos;s</SubmitButton>
                  <SubmitButton name="choice" value="cant_tell" className={buttonSecondary} pending="Saving…">Can&apos;t tell from the image</SubmitButton>
                  <span className="text-xs text-muted">The setter&apos;s and checkers&apos; answers stay hidden until you answer.</span>
                </div>
              </ActionForm>
            ) : answered ? (
              <>
                <ol className="space-y-1.5">
                  {q.options.map((o, i) => {
                    const right = o.id === q.correct_option;
                    const by = pickedBy.get(o.id) ?? [];
                    return (
                      <li key={o.id} className={`rounded-md border px-3 py-1.5 text-sm ${right ? "border-emerald-500/50 bg-emerald-500/10" : "border-line"}`}>
                        <span className="mr-2 text-muted">{LETTERS[i]}</span>{o.text}
                        {right && <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-400">setter&apos;s answer</span>}
                        {o.id === q.admin_choice && <span className="ml-2 text-xs text-muted">your answer</span>}
                        {by.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {by.map((m) => (
                              <span key={m} className={`${chip} ${right ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" : "border-red-500/40 text-red-600 dark:text-red-400"}`}>{m}</span>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <p className={`text-sm ${q.admin_choice === q.correct_option ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                  You answered &ldquo;{adminChoiceText}&rdquo; —{" "}
                  {q.admin_choice === q.correct_option ? "same as the setter." : "not the setter's answer."}
                </p>
              </>
            ) : (
              <ActionForm action={adminAnswerAction} className="space-y-1.5">
                <input type="hidden" name="question_id" value={q.id} />
                {[
                  ...q.options,
                  ...(q.question_type === "true_false" ? [] : [{ id: "none", text: "None of these is correct" }]),
                  { id: "cant_tell", text: "Can't tell from the image" },
                ].map((o, i) => (
                  <label
                    key={o.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/10"
                  >
                    <input type="radio" name="choice" value={o.id} required className="sr-only" />
                    {i < q.options.length ? <span className="text-muted">{LETTERS[i]}</span> : <span className="text-muted">·</span>}
                    <span className={i < q.options.length ? "" : "text-muted"}>{o.text}</span>
                  </label>
                ))}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <SubmitButton pending="Checking…">Answer and show the setter&apos;s</SubmitButton>
                  <span className="text-xs text-muted">The setter&apos;s, checkers&apos;, models&apos; and baseliners&apos; answers and the trace stay hidden until you answer.</span>
                </div>
              </ActionForm>
            )}
            {q.status === "flagged" && q.resolution && (
              <p className="text-sm text-red-600 dark:text-red-400">
                {FLAG_LABEL[q.resolution as FlagReason] ?? (q.resolution === "resubmitted" ? "The setter fixed it and sent it back for review." : q.resolution)}
              </p>
            )}
            {q.admin_note && <p className="text-sm text-muted">Admin note: {q.admin_note}</p>}
          </div>
          <div className="border-t border-line p-5">
            <ReviewPanel
              questionId={q.id}
              status={q.status}
              prompt={q.prompt}
              questionType={q.question_type}
              options={q.options}
              correctOption={q.correct_option}
              reviewed={Boolean(q.admin_reviewed_at)}
              startFixing={query.fix === "1" && q.status !== "dropped"}
            />
          </div>
        </section>

        <section className={`${card} p-5`}>
          {answered ? (
            <TraceSection
              questionId={q.id}
              trace={q.trace && { ...q.trace, at: q.trace.at.toISOString() }}
            />
          ) : (
            <>
              <h2 className="font-medium">Reasoning trace</h2>
              <p className="mt-1 text-sm text-muted">
                {q.trace ? "This question has a trace. " : ""}Shown once you&apos;ve answered the question above, since it gives the answer away.
              </p>
            </>
          )}
        </section>

        <details className={card}>
          <summary className={summary}>
            Model answers
            {q.in_sample && <span className="rounded bg-accent/10 px-1.5 py-0.5 text-xs font-normal text-accent">in the model-check sample</span>}
            <span className="ml-auto text-xs font-normal text-muted">
              {latest.size === 0
                ? "none yet"
                : answered
                  ? `${fooled.length} of ${picks.length} fooled${noAnswer.length ? ` · ${noAnswer.length} no usable answer` : ""}`
                  : `${latest.size} answer${latest.size === 1 ? "" : "s"} · hidden until you answer`}
            </span>
          </summary>
          <div className="space-y-4 border-t border-line p-5">
            {latest.size > 0 && !answered && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted">
                  Show each model&apos;s answer <span className="text-xs">(gives away the setter&apos;s answer before you&apos;ve answered blind)</span>
                </summary>
                <div className="mt-2">{modelTable}</div>
              </details>
            )}
            {latest.size > 0 && answered && modelTable}
            {open ? (
              <p className="text-sm text-muted">
                Description questions aren&apos;t part of the model check: a model&apos;s free-text answer can&apos;t be scored against the setter&apos;s automatically.
              </p>
            ) : models.length === 0 ? (
              <p className="text-sm text-muted">Add models on the <Link href="/admin/models" className="underline">Models</Link> page first.</p>
            ) : (
              <div className="space-y-3 rounded-lg border border-line p-3">
                <p className="text-sm font-medium">Run a model</p>
                {models.some((m) => m.api_ready) && (
                  <ActionForm action={runModelAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="question_id" value={q.id} />
                    <select name="model_id" className={`${select} max-w-xs`} aria-label="Model">
                      {models.filter((m) => m.api_ready).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                    <SubmitButton className={buttonSecondary} pending="Asking the model…">Ask by API</SubmitButton>
                  </ActionForm>
                )}
                <details>
                  <summary className="cursor-pointer text-sm text-accent">Record an answer by hand</summary>
                  <ActionForm action={manualModelAnswerAction} className="mt-2 space-y-2">
                    <input type="hidden" name="question_id" value={q.id} />
                    <input type="hidden" name="order" value={manualOrder.join(",")} />
                    <p className="text-xs text-muted">Give the model the image and this text (options in a fresh random order), then record its letter.</p>
                    <pre className="whitespace-pre-wrap rounded-md border border-line bg-background p-2 text-xs">{manualPrompt}</pre>
                    <div className="flex flex-wrap gap-2">
                      <select name="model_id" className={`${select} max-w-xs`} aria-label="Model">
                        {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                      <select name="chosen" className={`${select} max-w-[10rem]`} aria-label="Letter the model chose">
                        {manualOrder.map((oid, i) => <option key={oid} value={oid}>{LETTERS[i]}</option>)}
                      </select>
                    </div>
                    <textarea name="raw" rows={2} className={input} placeholder="Paste the model's reply (optional)" />
                    <SubmitButton className={buttonSecondary}>Record</SubmitButton>
                  </ActionForm>
                </details>
              </div>
            )}
          </div>
        </details>

        <details className={card}>
          <summary className={summary}>
            Baseliner answers
            <span className="ml-auto text-xs font-normal text-muted">
              {q.baselineAnswers.length === 0
                ? "none yet"
                : answered
                  ? `${baselineRight} of ${q.baselineAnswers.length} right`
                  : `${q.baselineAnswers.length} answer${q.baselineAnswers.length === 1 ? "" : "s"} · hidden until you answer`}
            </span>
          </summary>
          <div className="overflow-x-auto border-t border-line">
            {q.baselineAnswers.length === 0 ? (
              <p className="p-4 text-sm text-muted">
                {open ? "Baseliners only answer multiple-choice and true/false questions." : "No baseliner has answered this question yet."}
              </p>
            ) : answered ? (
              baselineTable
            ) : (
              <details className="p-4 text-sm">
                <summary className="cursor-pointer text-muted">
                  Show each baseliner&apos;s answer <span className="text-xs">(gives away the setter&apos;s answer before you&apos;ve answered blind)</span>
                </summary>
                <div className="mt-2">{baselineTable}</div>
              </details>
            )}
          </div>
        </details>

        <details className={card}>
          <summary className={summary}>
            Checks
            <span className="ml-auto text-xs font-normal text-muted">
              {q.checks.length === 0 ? "not sent for checking" : `${q.checks.length} checker${q.checks.length === 1 ? "" : "s"}${answered ? "" : " · hidden until you answer"}`}
            </span>
          </summary>
          <div className="overflow-x-auto border-t border-line">
            {q.checks.length === 0 ? (
              <p className="p-4 text-sm text-muted">Not sent for checking yet.</p>
            ) : !answered ? (
              hiddenUntilAnswered
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Checker</th>
                    <th className={th}>Blind answer</th>
                    <th className={th}>After seeing the answer</th>
                    <th className={`${th} text-right`}>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {q.checks.map((c) => (
                    <tr key={c.id}>
                      <td className={td}>
                        {c.checker_name}
                        <div className="text-xs text-muted">{c.role ? ROLE[c.role] : "Waiting"}</div>
                      </td>
                      <td className={td}>{optionText(c.blind_choice, c.blind_note)}</td>
                      <td className={td}>
                        {c.judgment ? (
                          <>
                            {JUDGMENT[c.judgment]}
                            {c.odd_one && <span className="text-muted"> — odd one: {ODD[c.odd_one]}</span>}
                            {c.judgment_reason && <div className="text-xs text-muted">&ldquo;{c.judgment_reason}&rdquo;</div>}
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className={`${td} text-right text-xs tabular-nums text-muted`}>{seconds(c.opened_at, c.blind_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </details>

        <details className={card}>
          <summary className={summary}>
            More
            <span className="ml-auto text-xs font-normal text-muted">history, move to another subtype, delete</span>
          </summary>
          <div className="divide-y divide-line border-t border-line">
            <div className="space-y-2 p-5">
              <h3 className="text-sm font-medium">History</h3>
              {q.history.length === 0 ? (
                <p className="text-xs text-muted">Nothing recorded yet.</p>
              ) : (
                <ul className="space-y-1 text-xs text-muted">
                  {q.history.map((h, i) => (
                    <li key={i}>{h.created_at.toLocaleString()} · {h.actor ?? "system"} · {h.action}</li>
                  ))}
                </ul>
              )}
            </div>
            {!q.uncategorised && (
              <div className="space-y-2 p-5">
                <h3 className="text-sm font-medium">Move to another subtype</h3>
                {moveForm}
              </div>
            )}
            <div className="space-y-2 p-5">
              <h3 className="text-sm font-medium text-red-600 dark:text-red-400">Delete this question</h3>
              <ActionForm action={deleteQuestionAction} className="space-y-2">
                <input type="hidden" name="question_id" value={q.id} />
                <p className="text-sm text-muted">
                  Removes it for good, with its {q.checks.length} check{q.checks.length === 1 ? "" : "s"} and{" "}
                  {q.modelAnswers.length} model answer{q.modelAnswers.length === 1 ? "" : "s"}. The setter loses it from their
                  list and it stops counting toward their target. The image is kept. To take it out of the benchmark but let
                  the setter fix it, drop it instead.
                </p>
                <SubmitButton className={buttonDanger} pending="Deleting…" confirm={`Delete question ${q.code} for good? This can't be undone.`}>
                  Delete question
                </SubmitButton>
              </ActionForm>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
