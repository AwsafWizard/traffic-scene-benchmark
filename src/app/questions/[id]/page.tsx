import { notFound } from "next/navigation";
import { FLAG_LABEL, type FlagReason } from "@/server/engine";
import { hfConfigured } from "@/server/hf";
import { editQuestionData } from "@/server/pages";
import { editRestartsChecking, setterCanEdit } from "@/server/questions";
import { imageSrc } from "@/server/storage";
import { deleteQuestionAction, resubmitQuestionAction } from "../../actions/annotator";
import { Notice, PageHeader } from "../../ui/components";
import SubmitButton from "../../ui/SubmitButton";
import { Send, Trash2 } from "lucide-react";
import { buttonDanger, buttonSecondary, icon } from "../../ui/styles";
import QuestionForm from "../../write/QuestionForm";

export default async function EditQuestionPage({ params }: PageProps<"/questions/[id]">) {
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
    return (
      <>
        <PageHeader title="Question" />
        <Notice>
          {question.sprint_status === "paused"
            ? "This question's sprint is paused. You can edit it again once the admin resumes the sprint."
            : <>This question has been accepted, so it can&apos;t be edited any more.</>}
        </Notice>
      </>
    );
  }

  const images = myImages.map((i) => ({
    id: i.id,
    src: imageSrc(i, 900),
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
        videosEnabled={hfConfigured()}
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
