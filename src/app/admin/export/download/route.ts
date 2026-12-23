import { audit } from "@/server/audit";
import { getSessionUser } from "@/server/auth";
import { datasetsSql, datasetWhere, type DatasetOption } from "@/server/datasets";
import { exportRecords, modelScores, toCsv } from "@/server/export";

// Thousands of questions with every model's reply take a while to gather.
export const maxDuration = 120;

/** This site's address as the browser sees it: behind a proxy, request.url can name the inner server. */
function originOf(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? url.protocol.replace(":", "");
  return `${protocol}://${host}`;
}

/** Admin-only download of one question set, with each question's images, checks and benchmark results. GET only; it changes nothing except the audit log. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });

  const params = new URL(request.url).searchParams;
  const format = params.get("format") === "csv" ? "csv" : "json";
  const sprint = Number(params.get("sprint"));
  const dataset = params.get("dataset") || "full";
  if (!datasetWhere(dataset)) return new Response("Bad dataset", { status: 400 });

  const options = (await datasetsSql(["dataset", "results", "status"])) as unknown as DatasetOption[];
  const chosen = options.find((o) => o.key === dataset);
  if (!chosen) return new Response("There's no such question list", { status: 404 });

  const records = await exportRecords({ sprintId: Number.isInteger(sprint) && sprint > 0 ? sprint : null, dataset, origin: originOf(request) });
  await audit(user.id, "export", null, { format, sprint: sprint || "all", dataset, count: records.length });

  const stamp = new Date().toISOString().slice(0, 10);
  const name = `dhakavqa-${dataset.replace("list:", "")}${sprint > 0 ? `-sprint${sprint}` : ""}-${stamp}.${format}`;
  const body =
    format === "csv"
      ? "\ufeff" + toCsv(records)
      : JSON.stringify(
          { exported_at: new Date().toISOString(), dataset: { key: dataset, name: chosen.label, about: chosen.about }, count: records.length, benchmark: modelScores(records), questions: records },
          null,
          2,
        );
  return new Response(body, {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
