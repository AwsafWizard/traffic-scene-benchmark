import { audit } from "@/server/audit";
import { getSessionUser } from "@/server/auth";
import { tracesForExport, tracesWorkbook, type TraceSource } from "@/server/traces";

// Fetching and shrinking several hundred images takes a while.
export const maxDuration = 300;

/**
 * Admin-only spreadsheet of reasoning traces, one row per question with its image. By default
 * only the generated ones (not yet edited by the admin), the ones that still need a human check;
 * ?source=all gives every trace. GET only; it changes nothing except the audit log.
 */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });

  const which = new URL(request.url).searchParams.get("source") ?? "generated";
  const sources: TraceSource[] | null =
    which === "all" ? ["sheet", "generated", "admin"] : which === "generated" ? ["generated"] : which === "admin" ? ["admin"] : null;
  if (!sources) return new Response("Bad source", { status: 400 });

  const rows = await tracesForExport(sources);
  const body = await tracesWorkbook(rows);
  await audit(user.id, "export.traces", null, { source: which, count: rows.length });

  const name = `dhakavqa-traces-${which}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
