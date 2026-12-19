import { audit } from "@/server/audit";
import { getSessionUser } from "@/server/auth";
import { baselineAnswerRecords, groupLabel } from "@/server/baseline";
import { csvCell } from "@/server/export";

/** Admin-only: every human baseline answer as CSV, one row per answer. */
export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });

  const rows = await baselineAnswerRecords();
  await audit(user.id, "baseline.export", null, { count: rows.length });

  const header = [
    "username", "name", "group", "question_code", "category", "subtype", "type", "question_status", "question",
    "options_as_shown", "chosen", "correct_answer", "is_correct", "seconds", "shown_at", "answered_at",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    const text = (id: string) => r.options.find((o) => o.id === id)?.text ?? id;
    lines.push(
      [
        r.username, r.name, groupLabel(r.grp), r.code, r.category, r.subtype, r.question_type, r.status, r.prompt,
        r.option_order.map(text).join(" | "), text(r.chosen_option), text(r.correct_option),
        r.chosen_option === r.correct_option ? "yes" : "no",
        Math.round((r.answered_at.getTime() - r.shown_at.getTime()) / 1000),
        r.shown_at.toISOString(), r.answered_at.toISOString(),
      ].map(csvCell).join(","),
    );
  }

  const name = `dhakavqa-human-baseline-${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
