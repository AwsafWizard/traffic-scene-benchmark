import { notFound } from "next/navigation";
import { FLAG_LABEL, type FlagReason } from "@/server/engine";
import { editQuestionData } from "@/server/pages";
import { editRestartsChecking, setterCanEdit } from "@/server/questions";
import { imageSrc, warmImageConnections } from "@/server/storage";
import { videosConfigured } from "@/server/videoStore";
import { deleteQuestionAction, resubmitQuestionAction } from "../../actions/annotator";
import { Notice, PageHeader, StatusBadge, TypeBadge, VBadge } from "../../ui/components";
import CopyQuestion from "../../ui/CopyQuestion";
import { questionText } from "../../ui/questionText";
import ZoomImage from "../../ui/ZoomImage";
import SubmitButton from "../../ui/SubmitButton";
import { Send, Trash2 } from "lucide-react";
import { buttonDanger, buttonSecondary, card, icon } from "../../ui/styles";
import QuestionForm from "../../write/QuestionForm";

const LETTERS = "ABCDE";

export default async function EditQuestionPage({ params }: PageProps<"/questions/[id]">) {
  warmImageConnections({ upload: true });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  // The whole page in one database round trip (see server/pages); only the author gets their question back.
  const { question, images: myImages, videos, tagGroups } = await editQuestionData(id);
  if (!question) notFound();
  const toFix = question.status === "returned" || question.status === "dropped";
  const restarts = editRestartsChecking(question.status);
  const verifying = question.sprint_status === "verifying";
  const flagReason = question.status === "flagged" ? FLAG_LABEL[question.resolution as FlagReason] : undefined;
  if (!setterCanEdit(question.status, question.sprint_status)) {
    // Locked, but the setter can still look at it and copy the image and question.
    const image = myImages.find((i) => i.id === question.image_id);
    const src = image && imageSrc(image);
    const open = question.question_type === "description";
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {src && (
            <>
              <ZoomImage
                src={src}
                alt="Traffic scene"
                marks={question.marks}
                caption={
                  // The whole question in full screen, read-only: the prompt and its answer.
                  <>
                    <p className="whitespace-pre-wrap text-base">{question.prompt}</p>
                    <p className="mt-1 text-emerald-400">
                      Answer:{" "}
                      {open ? question.options[0]?.text : question.options.find((o) => o.id === question.correct_option)?.text}
                    </p>
                  </>
                }
              />
              <CopyQuestion
                src={src}
                text={questionText(question.question_type, question.prompt, question.options.map((o) => o.text))}
                marks={question.marks}
              />
            </>
          )}
        </div>
        <div className="space-y-5">
          <PageHeader
            title={`Question ${question.code}`}
            sub={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={question.status} /> <VBadge v={question.verifiability} long />{" "}
                <TypeBadge type={question.question_type} long /> {question.label}
              </span>
            }
          />
          <Notice>
            {question.sprint_status === "paused"
              ? "This question's sprint is paused. You can edit it again once the admin resumes the sprint."
              : question.sprint_status === "writing_stopped"
                ? "The admin has stopped writing for this sprint, so written questions can't be changed now."
              : question.status === "accepted"
                ? <>This question has been accepted, so it can&apos;t be edited any more.</>
                : <>This question can&apos;t be edited any more.</>}
          </Notice>
          <section className={`${card} space-y-3 p-5`}>
            <p className="whitespace-pre-wrap text-base">{question.prompt}</p>
            {open ? (
              <div className="rounded-md border border-emerald-500/50 bg-emerald-500/10 px-3 py-1.5 text-sm">
                <div className="text-xs text-emerald-700 dark:text-emerald-400">Your answer</div>
                <span className="whitespace-pre-wrap">{question.options[0]?.text}</span>
              </div>
            ) : (
              <ol className="space-y-1.5">
                {question.options.map((o, i) => (
                  <li
                    key={o.id}
                    className={`rounded-md border px-3 py-1.5 text-sm ${o.id === question.correct_option ? "border-emerald-500/50 bg-emerald-500/10" : "border-line"}`}
                  >
                    {question.question_type !== "true_false" && <span className="mr-2 text-muted">{LETTERS[i]}</span>}
                    {o.text}
                    {o.id === question.correct_option && (
                      <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-400">your answer</span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    );
  }

  const images = myImages.map((i) => ({
    id: i.id,
    src: imageSrc(i, 900),
    thumb: imageSrc(i, 300),
    tagIds: i.tag_ids,
    sourceVideo: i.source_video,
    sourceTime: i.source_time,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title={toFix ? "Fix this question" : restarts ? "Edit and resubmit" : "Edit question"}
        sub={<span className="font-mono">{question.code}</span>}
      />
      {toFix && (
        <Notice tone="warn">
          <b>{question.status === "dropped" ? "The admin dropped this question:" : "The admin says:"}</b> {question.admin_note}
          <span className="mt-1 block">Fix it below and save, then send it back to the admin.</span>
        </Notice>
      )}
      {restarts && (
        <Notice tone="warn">
          {question.status === "flagged" ? (
            <>
              <b>Flagged{flagReason ? `: ${flagReason}` : question.resolution === "resubmitted" ? ": waiting for the admin" : ""}.</b>{" "}
            </>
          ) : (
            <b>Being checked. </b>
          )}
          {verifying
            ? "Saving a change resubmits it: the answers given so far are cleared and the same checkers answer it again."
            : "Verification has ended, so saving a change sends it to the admin for review."}
        </Notice>
      )}
      <QuestionForm
        mode="edit"
        resubmit={
          restarts
            ? verifying
              ? "Resubmit this question? The checkers' answers so far are cleared and they answer it again."
              : "Send the edited question to the admin for review?"
            : undefined
        }
        topics={[{ assignmentId: question.assignment_id, label: question.label, written: 0, target: 0, subtypes: question.subtypes }]}
        images={images}
        tagGroups={tagGroups}
        videosEnabled={videosConfigured()}
        videos={videos}
        initial={{
          assignmentId: question.assignment_id,
          subtypeId: question.subtype_id,
          imageId: question.image_id,
          prompt: question.prompt,
          questionType: question.question_type,
          options: question.options.map((o) => o.text),
          correctIndex: question.options.findIndex((o) => o.id === question.correct_option),
          marks: question.marks,
          questionId: question.id,
        }}
      />
      <div className="flex flex-wrap gap-3 border-t border-line pt-4">
        {toFix && (
          <form action={resubmitQuestionAction.bind(null, question.id)}>
            <SubmitButton className={buttonSecondary} pending="Sending…">
              <Send className={icon} aria-hidden="true" /> Send back to the admin
            </SubmitButton>
          </form>
        )}
        {question.status === "written" && (
          <form action={deleteQuestionAction.bind(null, question.id)}>
            <SubmitButton className={buttonDanger} pending="Deleting…" confirm="Delete this question?">
              <Trash2 className={icon} aria-hidden="true" /> Delete question
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
