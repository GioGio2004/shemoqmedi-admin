"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { showAlert, showError } from "@/components/admin/Alerts";
import { captionsForSave, type Captions } from "@/lib/studio/captions";
import { postActions } from "@/lib/studio/queue";
import { formatTbilisi } from "@/lib/studio/time";
import { RejectSheet, TimeSheet } from "../TimeSheet";
import { ConfirmSheet } from "../ui";
import { dropFromQueues } from "./optimistic";
import { listNames, targetNetworks, type Post } from "./view";

export type Busy = "publish" | "schedule" | "unschedule" | "retry" | "reject" | "save" | "delete" | null;

/**
 * Everything a post can have done to it, for its card and its detail sheet:
 * the same mutations (with the same optimistic moves between tabs), the
 * same confirmations (Publish now asks first; Schedule picks a time; Reject
 * takes a note; Delete says what stays on the networks) and the same
 * messages as before the redesign. `error` keeps the last failure for a
 * sheet to show inline (a toast only lasts a few seconds). `onDeleted` runs
 * before the delete is sent: the sheet must stop reading the post first.
 */
export function usePostControls(post: Post, now: number, { onRejected, onDeleted }: { onRejected?: () => void; onDeleted?: () => void } = {}) {
  const update = useMutation(api.social.update);
  const publish = useMutation(api.social.publish).withOptimisticUpdate((store, { id }) => dropFromQueues(store, id, ["all", "scheduled"]));
  const unschedule = useMutation(api.social.unschedule).withOptimisticUpdate((store, { id }) => dropFromQueues(store, id, ["all", "waiting"]));
  const reject = useMutation(api.social.reject).withOptimisticUpdate((store, { id }) => dropFromQueues(store, id, ["all", "rejected"]));
  const retry = useMutation(api.social.retry).withOptimisticUpdate((store, { id }) => dropFromQueues(store, id, ["all", "scheduled", "sent"]));

  const removePost = useMutation(api.social.remove).withOptimisticUpdate((store, { id }) => dropFromQueues(store, id, []));

  const [sheet, setSheet] = useState<"publish" | "schedule" | "reject" | "delete" | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<unknown>(null);

  const actions = postActions(post, now);
  const story = post.placement === "story";
  const goesTo = listNames(targetNetworks(post, post.captions)) || "no network yet";

  async function run(label: Exclude<Busy, null>, fn: () => Promise<unknown>, done?: string) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      if (done) showAlert(done, "success");
    } catch (err) {
      showError(err);
      setError(err);
      throw err;
    } finally {
      setBusy(null);
    }
  }

  const sheets = (
    <>
      <ConfirmSheet
        open={sheet === "publish"}
        onClose={() => setSheet(null)}
        title="Publish now?"
        confirmLabel="Publish now"
        body={
          <>
            It goes out right away {story ? "as a story " : ""}to <strong>{goesTo}</strong>. Networks without a connected account are skipped.
          </>
        }
        onConfirm={() => run("publish", () => publish({ id: post.id }), "Publishing.")}
      />
      <TimeSheet
        open={sheet === "schedule"}
        onClose={() => setSheet(null)}
        title={post.status === "scheduled" ? "Move the time" : "Schedule"}
        confirmLabel="Schedule"
        initial={post.scheduledFor}
        intro={
          <>
            Goes out {story ? "as a story " : ""}to <strong>{goesTo}</strong> at this time.
          </>
        }
        onPick={(at) => run("schedule", () => publish({ id: post.id, at }), `Scheduled for ${formatTbilisi(at)}.`)}
      />
      <RejectSheet
        open={sheet === "reject"}
        onClose={() => setSheet(null)}
        onReject={async (note) => {
          await run("reject", () => reject({ id: post.id, note: note || undefined }), "Rejected.");
          onRejected?.();
        }}
      />
      <ConfirmSheet
        open={sheet === "delete"}
        onClose={() => setSheet(null)}
        title="Delete this post?"
        confirmLabel="Delete post"
        body={
          post.status === "sent" ? (
            <>
              It is removed from the Studio for good. What already went out <strong>stays on the networks</strong>: delete it there too if you want it gone.
            </>
          ) : post.status === "scheduled" ? (
            <>Its scheduled publish is cancelled and the post is removed for good. Its pictures and videos stay stored.</>
          ) : (
            <>The post is removed from the Studio for good. Its pictures and videos stay stored.</>
          )
        }
        onConfirm={async () => {
          // The sheet stops reading the post before it is gone (a missing post is an error to its query).
          onDeleted?.();
          try {
            await removePost({ id: post.id });
            showAlert("Post deleted.", "success");
          } catch (err) {
            showError(err);
          }
        }}
      />
    </>
  );

  return {
    actions,
    busy,
    error,
    clearError: () => setError(null),
    sheets,
    askPublish: () => setSheet("publish"),
    askSchedule: () => setSheet("schedule"),
    askReject: () => setSheet("reject"),
    askDelete: () => setSheet("delete"),
    unschedule: () => run("unschedule", () => unschedule({ id: post.id }), "Unscheduled: back in Waiting.").catch(() => {}),
    retry: () => run("retry", () => retry({ id: post.id }), "Publishing the networks that didn't go out.").catch(() => {}),
    /** Saves the caption edits; `clear` drops the kept draft once saved. */
    save: (draft: Captions | null, clear: () => void) =>
      run(
        "save",
        async () => {
          await update({ id: post.id, captions: captionsForSave(draft ?? {}) });
          clear();
        },
        actions.editResets ? "Saved. The post is back in Waiting." : "Saved.",
      ).catch(() => {}),
  };
}

export type PostControls = ReturnType<typeof usePostControls>;
