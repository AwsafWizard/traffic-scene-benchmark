import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { imageSrc, warmImageConnections } from "@/server/storage";
import { writeData } from "@/server/pages";
import { videosConfigured } from "@/server/videoStore";
import { Notice, PageHeader } from "../ui/components";
import { PICK_COOKIE } from "./pickCookie";
import QuestionForm, { type FormImage, type FormTopic } from "./QuestionForm";

export default async function WritePage({ searchParams }: PageProps<"/write">) {
  warmImageConnections({ upload: true });
  // The whole page in one database round trip (see server/pages).
  const [{ sprint, topics: all, grounder: grounding, images: myImages, videos: library, tagGroups: groups }, { topic }] =
    await Promise.all([writeData(), searchParams]);
  if (grounding) redirect("/");
  // A topic whose subtypes were all hidden or deleted has nothing left to write in.
  const topics = all.filter((t) => t.subtypes.length > 0);

  if (sprint?.status !== "writing" || sprint.writing_stopped) {
    return (
      <>
        <PageHeader title="Write a question" />
        <Notice>Writing is closed right now. <Link href="/" className="underline">Back home</Link></Notice>
      </>
    );
  }
  if (topics.length === 0) {
    return (
      <>
        <PageHeader title="Write a question" />
        <Notice>You don&apos;t have a topic in this sprint yet.</Notice>
      </>
    );
  }

  const formTopics: FormTopic[] = topics.map((t) => ({
    assignmentId: t.id,
    label: t.subtype_id
      ? `${t.subtype_code} ${t.subtype_name}`
      : t.category_code ? `${t.category_code}. ${t.category_name} (whole type)` : "Any type (expert)",
    written: t.written,
    target: t.target,
    expert: t.category_code === null,
    subtypes: t.subtypes,
  }));
  // An expert who has written their whole quota has nothing left to write (they can still edit).
  const expertTopic = formTopics.find((t) => t.expert);
  if (expertTopic && formTopics.length === 1 && expertTopic.written >= expertTopic.target) {
    return (
      <>
        <PageHeader title="Write a question" />
        <Notice>
          You&apos;ve written all {expertTopic.target} of your questions for this sprint. You can still change them from{" "}
          <Link href="/questions" className="underline">My questions</Link>.
        </Notice>
      </>
    );
  }
  const images: FormImage[] = myImages.map((i) => ({
    id: i.id,
    src: imageSrc(i, 900),
    thumb: imageSrc(i, 300),
    tagIds: i.tag_ids,
    sourceVideo: i.source_video,
    sourceTime: i.source_time,
  }));
  const videos = library;
  const tagGroups = groups;
  // Start from the topic and subtype the setter last picked (see PICK_COOKIE), unless
  // they followed a link to another topic. Stale ids from an old sprint match nothing.
  const [pickedTopic, pickedSubtype] = ((await cookies()).get(PICK_COOKIE)?.value ?? "").split(".");
  const selected =
    formTopics.find((t) => String(t.assignmentId) === (topic ?? pickedTopic)) ?? formTopics[0];
  const subtypeId =
    selected.subtypes.find((s) => String(s.id) === pickedSubtype && String(selected.assignmentId) === pickedTopic)?.id ??
    selected.subtypes[0]?.id ??
    0;

  return (
    <>
      <PageHeader
        title="Write a question"
        sub={
          sprint.kind === "expert"
            ? `Expert sprint: write ${sprint.expert_quota} questions the AI models get wrong, on any type. You score only for the models your accepted questions fool, and fooling a model where it's usually right pays most. Make sure your answer is right: checkers verify it first.`
            : "Pick the subtype, choose or upload the image, then write the question and its answer. The subtype decides the kind of question: multiple choice, true/false or description."
        }
      />
      <QuestionForm
        mode="create"
        topics={formTopics}
        images={images}
        tagGroups={tagGroups}
        videosEnabled={videosConfigured()}
        videos={videos}
        initial={{ assignmentId: selected.assignmentId, subtypeId }}
      />
    </>
  );
}
