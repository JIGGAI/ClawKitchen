"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { useToast } from "@/components/ToastProvider";
import { errorMessage } from "@/lib/errors";
import { fetchJson } from "@/lib/fetch-json";
import type { TicketStage } from "@/lib/tickets";
import { parseTicketComments } from "@/lib/ticket-comments";
import { TicketAssignControl } from "@/app/tickets/[ticket]/TicketAssignControl";

export function isPostCommentDisabled(commentBody: string, isPending: boolean) {
  return isPending || commentBody.trim().length == 0;
}

export function TicketDetailClient(props: {
  teamId: string;
  ticketId: string;
  file: string;
  markdown: string;
  stage: TicketStage;
  backHref?: string;
  currentOwner?: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: "goals" | "delete" }>(null);

  const comments = useMemo(() => parseTicketComments(props.markdown), [props.markdown]);

  const [commentAuthor, setCommentAuthor] = useState<string>("");
  const [commentBody, setCommentBody] = useState<string>("");
  const [transitionOwner, setTransitionOwner] = useState("");
  const [actionability, setActionability] = useState("");

  async function moveToGoals() {
    setError(null);
    await fetchJson(`/api/teams/${encodeURIComponent(props.teamId)}/tickets/move-to-goals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: props.ticketId }),
    });
  }

  async function deleteTicket() {
    setError(null);
    await fetchJson(`/api/teams/${encodeURIComponent(props.teamId)}/tickets/delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: props.ticketId }),
    });
  }

  async function moveTicket(to: TicketStage) {
    setError(null);
    await fetchJson(`/api/teams/${encodeURIComponent(props.teamId)}/tickets/move`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: props.ticketId, to,
        ...(transitionOwner ? { owner: transitionOwner } : {}),
        ...(actionability ? { actionability } : {}),
      }),
    });
  }

  async function submitComment() {
    setError(null);
    const body = commentBody.trim();
    if (!body) throw new Error("Comment cannot be empty.");

    await fetchJson(`/api/teams/${encodeURIComponent(props.teamId)}/tickets/comment`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket: props.ticketId,
        author: commentAuthor.trim() || undefined,
        comment: body,
      }),
    });

    setCommentBody("");
    toast.push({ kind: "success", message: "Comment added." });
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Link href={props.backHref ?? "/tickets"} className="text-sm font-medium hover:underline">
          ← Back
        </Link>
        <span className="text-xs text-[color:var(--ck-text-tertiary)]">{props.file}</span>
      </div>

      {error ? (
        <div className="ck-card border border-[color:var(--ck-border-strong)] p-3 text-sm text-[color:var(--ck-text-primary)]">
          {error}
        </div>
      ) : null}

      <div className="ck-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-[color:var(--ck-text-primary)]">Ticket</div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <label className="flex items-center gap-2 text-xs text-[color:var(--ck-text-secondary)]">
              <span>Request status</span>
              <select
                className="rounded border border-[color:var(--ck-border-subtle)] bg-white/5 px-2 py-1 text-xs text-[color:var(--ck-text-primary)]"
                disabled={isPending}
                value={props.stage}
                onChange={(e) => {
                  const next = e.target.value as TicketStage;
                  if (next === props.stage) return;

                  if (next === "done") {
                    const ok = window.confirm(
                      "Request Done? The shared lifecycle service must verify the required review and closeout evidence. This does not override any gate.",
                    );
                    if (!ok) return;
                  }

                  startTransition(() => {
                    moveTicket(next)
                      .then(() => {
                        toast.push({ kind: "success", message: `Status updated to ${next}.` });
                        router.refresh();
                      })
                      .catch((err: unknown) => setError(errorMessage(err)));
                  });
                }}
              >
                <option value="backlog">backlog</option>
                <option value="in-progress">in-progress</option>
                <option value="testing">testing</option>
                <option value="done">done</option>
              </select>
            </label>

            <label className="text-xs">Transition owner
              <input aria-label="Transition owner" placeholder="keep owner (QA: test)" value={transitionOwner}
                onChange={(event) => setTransitionOwner(event.target.value.trim())} disabled={isPending}
                className="ml-2 rounded border bg-transparent px-2 py-1" />
            </label>
            <label className="text-xs">Actionability
              <select aria-label="Actionability" value={actionability} onChange={(event) => setActionability(event.target.value)} disabled={isPending}
                className="ml-2 rounded border bg-transparent px-2 py-1">
                <option value="">service default</option>
                <option value="active">active</option><option value="blocked">blocked</option>
                <option value="waiting">waiting</option><option value="date-gated">date-gated</option>
              </select>
            </label>
            <button disabled={isPending || (!transitionOwner && !actionability)} className="rounded border px-2 py-1 text-xs"
              onClick={() => startTransition(() => {
                moveTicket(props.stage).then(() => router.refresh()).catch((err: unknown) => setError(errorMessage(err)));
              })}>Apply workflow fields</button>
            <button
              className="rounded border border-[color:var(--ck-border-subtle)] px-3 py-1.5 text-xs font-medium text-[color:var(--ck-text-secondary)] hover:border-[color:var(--ck-border-strong)]"
              onClick={() => setConfirm({ kind: "goals" })}
              title="Unavailable until supported by the shared lifecycle service"
              disabled={true}
            >
              Move to Goals
            </button>
            <button
              className="rounded border border-[color:var(--ck-accent-red)] bg-[color:var(--ck-accent-red-soft)] px-3 py-1.5 text-xs font-medium text-[color:var(--ck-accent-red)] hover:bg-[color:var(--ck-accent-red-soft-strong)]"
              onClick={() => setConfirm({ kind: "delete" })}
              title="Unavailable until supported by the shared lifecycle service"
              disabled={true}
            >
              Delete Ticket
            </button>
          </div>
        </div>

        {props.currentOwner !== undefined ? (
          <div className="mt-4">
            <TicketAssignControl teamId={props.teamId} ticket={props.ticketId} currentOwner={props.currentOwner ?? null} />
          </div>
        ) : null}

        <div className="mt-6 border-t border-[color:var(--ck-border-subtle)] pt-6">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm font-semibold text-[color:var(--ck-text-primary)]">Comments</div>
            <div className="text-xs text-[color:var(--ck-text-tertiary)]">{comments.length}</div>
          </div>

          {comments.length ? (
            <div className="mt-3 space-y-3">
              {comments.map((c, idx) => (
                <div
                  key={`${c.timestamp}-${idx}`}
                  className="rounded-lg border border-[color:var(--ck-border-subtle)] bg-black/10 p-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <div className="text-xs font-medium text-[color:var(--ck-text-primary)]">{c.authorName}</div>
                      {c.authorRole ? (
                        <div className="rounded border border-[color:var(--ck-border-subtle)] bg-black/10 px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--ck-text-tertiary)]">
                          {c.authorRole}
                        </div>
                      ) : null}
                    </div>
                    <div className="text-xs text-[color:var(--ck-text-tertiary)]">{c.timestamp}</div>
                  </div>
                  <div className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[color:var(--ck-text-secondary)]">
                    {c.body}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 text-sm text-[color:var(--ck-text-secondary)]">No comments yet.</div>
          )}

          <div className="mt-4 border-t border-[color:var(--ck-border-subtle)] pt-4">
            <div className="text-sm font-semibold text-[color:var(--ck-text-primary)]">Add comment</div>

            <div className="mt-3 grid gap-3">
              <div className="grid gap-1">
                <label className="text-xs font-medium text-[color:var(--ck-text-secondary)]" htmlFor="ck-comment-author">
                  Author (optional)
                </label>
                <input
                  id="ck-comment-author"
                  value={commentAuthor}
                  onChange={(e) => setCommentAuthor(e.target.value)}
                  placeholder="unknown"
                  className="w-full rounded border border-[color:var(--ck-border-subtle)] bg-white/5 px-3 py-2 text-sm text-[color:var(--ck-text-primary)] outline-none focus:border-[color:var(--ck-border-strong)]"
                  disabled={isPending}
                />
              </div>

              <div className="grid gap-1">
                <label className="text-xs font-medium text-[color:var(--ck-text-secondary)]" htmlFor="ck-comment-body">
                  Comment
                </label>
                <textarea
                  id="ck-comment-body"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  rows={4}
                  className="w-full rounded border border-[color:var(--ck-border-subtle)] bg-white/5 px-3 py-2 text-sm text-[color:var(--ck-text-primary)] outline-none focus:border-[color:var(--ck-border-strong)]"
                  disabled={isPending}
                />
              </div>

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  aria-busy={isPending}
                  className={
                    "rounded-lg bg-[color:var(--ck-accent)] px-3 py-2 text-xs font-semibold text-black transition " +
                    "hover:brightness-110 active:brightness-95 " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ck-border-strong)] focus-visible:ring-offset-2 focus-visible:ring-offset-black/30 " +
                    "disabled:cursor-not-allowed disabled:border disabled:border-[color:var(--ck-border-subtle)] disabled:bg-white/5 disabled:text-[color:var(--ck-text-tertiary)]"
                  }
                  onClick={() => {
                    startTransition(() => {
                      submitComment().catch((e: unknown) => setError(errorMessage(e)));
                    });
                  }}
                  disabled={isPostCommentDisabled(commentBody, isPending)}
                >
                  {isPending ? "Posting…" : "Post comment"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="ck-card p-6">
        <pre className="whitespace-pre-wrap break-words text-sm leading-6 text-[color:var(--ck-text-primary)]">
          {props.markdown}
        </pre>
      </div>

      {confirm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="ck-card w-full max-w-lg rounded-2xl border border-[color:var(--ck-border-strong)] p-4">
            <div className="text-sm font-semibold text-[color:var(--ck-text-primary)]">
              {confirm.kind === "goals" ? "Move to Goals" : "Delete ticket"}
            </div>

            <div className="mt-2 text-sm text-[color:var(--ck-text-secondary)]">
              {confirm.kind === "goals" ? (
                <>
                  This will move the ticket out of the work lanes into <code>work/goals/</code> so it won’t be picked up by
                  automation.
                </>
              ) : (
                <>This will permanently remove the ticket markdown file. Assignment stubs (if any) will be archived.</>
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                className="rounded border border-[color:var(--ck-border-subtle)] px-3 py-1.5 text-xs text-[color:var(--ck-text-secondary)]"
                onClick={() => setConfirm(null)}
                disabled={isPending}
              >
                Cancel
              </button>
              <button
                className={
                  confirm.kind === "delete"
                    ? "rounded bg-[color:var(--ck-accent-red)] px-3 py-1.5 text-xs font-medium text-white"
                    : "rounded bg-[color:var(--ck-accent)] px-3 py-1.5 text-xs font-medium text-black"
                }
                onClick={() => {
                  const kind = confirm.kind;
                  setConfirm(null);
                  startTransition(() => {
                    const op = kind === "goals" ? moveToGoals() : deleteTicket();
                    op
                      .then(() => {
                        toast.push({
                          kind: "success",
                          message: kind === "delete" ? "Ticket deleted." : "Moved to Goals.",
                        });
                        if (kind === "delete") {
                          router.push(props.backHref ?? "/tickets");
                        } else {
                          router.refresh();
                        }
                      })
                      .catch((e: unknown) => setError(errorMessage(e)));
                  });
                }}
                disabled={isPending}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
