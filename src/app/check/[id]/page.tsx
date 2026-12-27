import { notFound } from "next/navigation";
import { preload } from "react-dom";
import { withoutImage } from "@/server/checks";
import { checkTaskData } from "@/server/pages";
import { imageSrc, warmImageConnections } from "@/server/storage";
import ZoomImage from "../../ui/ZoomImage";
import CheckTask from "./CheckTask";

export default async function CheckTaskPage({ params }: PageProps<"/check/[id]">) {
  warmImageConnections();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  // The task, the queue and marking it opened: one database round trip (see server/pages).
  const { task, todo, done } = await checkTaskData(id);
  if (!task) notFound();

  // Fetch the next task's image while this one is answered, so it's already in
  // the browser cache when "Next question" opens it. Links are signed at the top of
  // the hour, so the next page asks for exactly this one.
  const next = todo.find((t) => t.check_id !== id);
  if (next) preload(imageSrc(next.image), { as: "image", fetchPriority: "low" });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="lg:sticky lg:top-6 lg:self-start">
        <ZoomImage src={imageSrc(task.image)} alt="Traffic scene" marks={task.marks} />
      </div>
      {/* Keyed by check, so moving to another task starts with fresh form state. */}
      <CheckTask key={id} task={withoutImage(task)} done={done} todo={todo.length} />
    </div>
  );
}
