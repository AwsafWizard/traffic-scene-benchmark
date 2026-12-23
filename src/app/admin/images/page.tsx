import { adminStatement } from "@/server/adminPages";
import { datasetsSql, type DatasetOption } from "@/server/datasets";
import { sql } from "@/server/db";
import { reviewQueueSql, type QueueRow } from "@/server/imageReviews";
import { Help, Notice, PageHeader, Reveal } from "../../ui/components";
import { buttonSecondary } from "../../ui/styles";
import ImportFile from "./ImportFile";
import Reviewer from "./Reviewer";
import { readView } from "./view";

export default async function ImagesPage({ searchParams }: PageProps<"/admin/images">) {
  // One statement: the admin check and every read (see server/adminPages).
  const [{ rows }, params] = await Promise.all([adminStatement({
    queue: reviewQueueSql(),
    datasets: datasetsSql(),
    missing: sql`select count(*)::int as n from images i where not exists (select 1 from image_detections d where d.image_id = i.id)`,
  }), searchParams]);
  const queue = rows.queue as QueueRow[];
  const missing = rows.missing[0].n as number;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Images"
        sub="Check what will be blurred before the images are published."
        actions={queue.length > 0 && <a href="/api/admin/image-reviews" download className={buttonSecondary}>Download reviews</a>}
      />
      {queue.length > 0 ? <Reviewer queue={queue} datasets={rows.datasets as DatasetOption[]} start={readView(params)} /> : <Notice>No boxes yet. Import the detector&apos;s file to start.</Notice>}
      <Help label="How this works">
        <p>
          A detector looked for faces and number plates in every image, and its boxes are drawn on the original. Switch off the wrong ones and
          draw over anything it missed. It doesn&apos;t look for phone numbers, so watch for those on rickshaws, CNGs and signs.
        </p>
        <p>
          Every image has its own number, which never changes. To split the work, each person types their numbers in the range boxes, say 1 to
          264, and bookmarks the page: the address keeps the range and the place. Enter marks an image reviewed; the arrow keys, the strip and
          the number box only move around.
        </p>
        <p>
          Nothing here changes the images on this site. Download the reviews when you&apos;re finished: the blurred copies are made from that file.
        </p>
      </Help>
      {queue.length > 0 && missing > 0 && (
        <p className="text-sm text-muted">{missing.toLocaleString()} {missing === 1 ? "image has" : "images have"} not been through the detector yet, so {missing === 1 ? "it isn't" : "they aren't"} listed here.</p>
      )}
      <Reveal label="Import boxes">
        <ImportFile />
      </Reveal>
    </div>
  );
}
