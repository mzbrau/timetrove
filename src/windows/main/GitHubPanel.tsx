import { LogicalPosition } from "@tauri-apps/api/dpi";
import { listen } from "@tauri-apps/api/event";
import { CheckMenuItem, Menu, MenuItem } from "@tauri-apps/api/menu";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "../../shared/api";
import type {
  GithubActivityDigest,
  GithubCommitSummary,
  GithubPrCheck,
  GithubPrDetail,
  GithubPrNote,
  GithubPrReview,
  GithubPrSummary,
  GithubPrThread,
  GithubPrTimelineItem,
  GithubPrTimelineKind,
  GithubPrTriage,
  GithubPrTriageStatus,
} from "../../shared/types";
import {
  attentionWhy,
  isAuthored,
  partitionLanes,
  prKey,
  waitingWhy,
  yourActionLabel,
  yourActionSigClass,
} from "./githubLanes";

const REPO_PALETTE = [
  "#E4572E",
  "#F3A712",
  "#17BEBB",
  "#2E86AB",
  "#A23B72",
  "#76B041",
  "#D64045",
  "#5C80BC",
  "#2A9D8F",
  "#E76F51",
  "#9B5DE5",
  "#00BBF9",
  "#F15BB5",
  "#00F5D4",
  "#9C6644",
  "#6D597A",
];

function repoAccent(repo: string): string {
  let h = 0;
  for (let i = 0; i < repo.length; i++) {
    h = (h * 31 + repo.charCodeAt(i)) >>> 0;
  }
  return REPO_PALETTE[h % REPO_PALETTE.length] ?? REPO_PALETTE[0];
}

function noteKey(repo: string, number: number): string {
  return prKey(repo, number);
}

function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function relativeAge(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w ago`;
}

function checkLabel(status: string): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "Checks pass";
    case "FAILURE":
    case "ERROR":
      return "Checks fail";
    case "PENDING":
    case "EXPECTED":
      return "Checks pending";
    default:
      return status ? status.replace(/_/g, " ") : "No checks";
  }
}

function checkShortLabel(status: string): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "Checks";
    case "FAILURE":
    case "ERROR":
      return "Checks fail";
    case "PENDING":
    case "EXPECTED":
      return "Checks pending";
    default:
      return status ? status.replace(/_/g, " ") : "No checks";
  }
}

function checkSigClass(status: string): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "ok";
    case "FAILURE":
    case "ERROR":
      return "bad";
    case "PENDING":
    case "EXPECTED":
      return "warn";
    default:
      return "mute";
  }
}

function checkClass(status: string): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "gh-pill-ok";
    case "FAILURE":
    case "ERROR":
      return "gh-pill-bad";
    case "PENDING":
    case "EXPECTED":
      return "gh-pill-warn";
    default:
      return "gh-pill-muted";
  }
}

function reviewLabel(decision: string): string {
  switch (decision.toUpperCase()) {
    case "APPROVED":
      return "Approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "REVIEW_REQUIRED":
      return "Review required";
    case "":
      return "No decision";
    default:
      return decision.replace(/_/g, " ");
  }
}

function reviewClass(decision: string): string {
  switch (decision.toUpperCase()) {
    case "APPROVED":
      return "gh-pill-ok";
    case "CHANGES_REQUESTED":
      return "gh-pill-bad";
    case "REVIEW_REQUIRED":
      return "gh-pill-warn";
    default:
      return "gh-pill-muted";
  }
}

function reviewSigClass(decision: string, needsMyReview: boolean): string {
  if (needsMyReview) return "action";
  switch (decision.toUpperCase()) {
    case "APPROVED":
      return "ok";
    case "CHANGES_REQUESTED":
      return "bad";
    case "REVIEW_REQUIRED":
      return "warn";
    default:
      return "mute";
  }
}

function reviewStateLabel(state: string): string {
  switch (state.toUpperCase()) {
    case "APPROVED":
      return "Approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "COMMENTED":
      return "Commented";
    case "DISMISSED":
      return "Dismissed";
    case "PENDING":
      return "Pending";
    default:
      return state.replace(/_/g, " ") || "Review";
  }
}

function timelineKindLabel(kind: GithubPrTimelineKind): string {
  switch (kind) {
    case "opened":
      return "Opened";
    case "commit":
      return "Commit";
    case "comment":
      return "Comment";
    case "reviewComment":
      return "Review comment";
    case "review":
      return "Review";
    case "closed":
      return "Closed";
    case "reopened":
      return "Reopened";
    case "merged":
      return "Merged";
    default:
      return kind;
  }
}

function openUrl(url: string) {
  if (!url) return;
  void api.openExternalUrl(url).catch(() => {});
}

function notesMapFromList(notes: GithubPrNote[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const n of notes) {
    if (n.note.trim()) {
      map[noteKey(n.repoFullName, n.prNumber)] = n.note;
    }
  }
  return map;
}

function triageMapFromList(
  rows: GithubPrTriage[],
): Record<string, GithubPrTriageStatus> {
  const map: Record<string, GithubPrTriageStatus> = {};
  for (const row of rows) {
    if (row.status === "handled" || row.status === "complete") {
      map[noteKey(row.repoFullName, row.prNumber)] = row.status;
    }
  }
  return map;
}

type CompactPrRowProps = {
  pr: GithubPrSummary;
  authored: boolean;
  inNeedsLane: boolean;
  selected: boolean;
  note: string;
  triageStatus: GithubPrTriageStatus | null;
  onSelect: () => void;
  onClearNote: () => void;
  onTriageChange: (
    repoFullName: string,
    prNumber: number,
    status: GithubPrTriageStatus | null,
  ) => void;
};

function CompactPrRow({
  pr,
  authored,
  inNeedsLane,
  selected,
  note,
  triageStatus,
  onSelect,
  onClearNote,
  onTriageChange,
}: CompactPrRowProps) {
  const accent = repoAccent(pr.repoFullName);
  const dimmed = triageStatus === "handled" || triageStatus === "complete";
  const why = inNeedsLane
    ? attentionWhy(pr, authored)
    : waitingWhy(pr, authored);
  const whyClass =
    why === "Changes requested" || why === "Checks failing"
      ? "block"
      : why === "Awaiting review"
        ? "wait"
        : why
          ? "action"
          : "";

  const setTriage = async (next: GithubPrTriageStatus | null) => {
    try {
      const saved = await api.setGithubPrTriage(
        pr.repoFullName,
        pr.number,
        next ?? "",
      );
      const resolved =
        saved?.status === "handled" || saved?.status === "complete"
          ? saved.status
          : null;
      onTriageChange(pr.repoFullName, pr.number, resolved);
    } catch {
      // Context menu has no inline error surface; refresh will reconcile.
    }
  };

  const onContextMenu = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const handled = triageStatus === "handled";
    const complete = triageStatus === "complete";
    const items = [
      await CheckMenuItem.new({
        id: "handled",
        text: "Handled",
        checked: handled,
        action: () => {
          void setTriage(handled ? null : "handled");
        },
      }),
      await CheckMenuItem.new({
        id: "complete",
        text: "Complete",
        checked: complete,
        action: () => {
          void setTriage(complete ? null : "complete");
        },
      }),
      await MenuItem.new({
        id: "open",
        text: "Open on GitHub",
        action: () => openUrl(pr.url),
      }),
    ];
    const menu = await Menu.new({ items });
    await menu.popup(new LogicalPosition(e.clientX, e.clientY));
  };

  const threadSig =
    pr.unresolvedCommentCount > 0
      ? { cls: "bad", label: `${pr.unresolvedCommentCount} threads` }
      : { cls: "mute", label: "No threads" };

  const reviewSigCls = reviewSigClass(pr.reviewDecision, pr.needsMyReview);
  const reviewSigLabel = pr.needsMyReview
    ? "Your turn"
    : reviewLabel(pr.reviewDecision);

  return (
    <div
      className={`gh-lane-row${inNeedsLane ? " gh-lane-row-needs" : ""}${selected ? " gh-lane-row-selected" : ""}${dimmed ? " gh-pr-dimmed" : ""}`}
      style={{ ["--gh-accent" as string]: accent }}
      role="button"
      tabIndex={0}
      aria-expanded={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      onContextMenu={(e) => {
        void onContextMenu(e);
      }}
    >
      <span className="gh-lane-accent" aria-hidden />
      <div className="gh-lane-body">
        <div className="gh-lane-top">
          <button
            type="button"
            className="gh-lane-title"
            title="Open on GitHub"
            onClick={(e) => {
              e.stopPropagation();
              openUrl(pr.url);
            }}
          >
            {pr.title}
          </button>
          <span className="gh-lane-num mono muted">#{pr.number}</span>
        </div>
        <div className="gh-lane-sub">
          <span
            className={`gh-role-chip${authored ? " gh-role-mine" : " gh-role-review"}`}
          >
            {authored ? "Yours" : `by ${pr.authorLogin?.trim() || "unknown"}`}
          </span>
          <span className="gh-repo" style={{ color: accent }}>
            {pr.repoFullName}
          </span>
          <span className="muted" title={fmtWhen(pr.createdAt)}>
            {relativeAge(pr.createdAt)}
          </span>
          {why && (
            <span className={`gh-why-chip${whyClass ? ` gh-why-${whyClass}` : ""}`}>
              {why}
            </span>
          )}
          {triageStatus === "handled" && (
            <span className="gh-badge-triage">Handled</span>
          )}
          {triageStatus === "complete" && (
            <span className="gh-badge-triage">Complete</span>
          )}
        </div>
        {note.trim() && !selected && (
          <div
            className="gh-pr-note-strip"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <p className="gh-pr-note-text">{note}</p>
            <button
              type="button"
              className="btn btn-ghost gh-pr-note-clear"
              onClick={(e) => {
                e.stopPropagation();
                onClearNote();
              }}
            >
              Clear
            </button>
          </div>
        )}
      </div>
      <div className="gh-lane-signals" aria-hidden>
        <span className={`gh-sig gh-sig-${checkSigClass(pr.checkStatus)}`}>
          {checkShortLabel(pr.checkStatus)}
        </span>
        <span className={`gh-sig gh-sig-${reviewSigCls}`}>{reviewSigLabel}</span>
        <span className={`gh-sig gh-sig-${threadSig.cls}`}>
          {threadSig.label}
        </span>
      </div>
    </div>
  );
}

type PrDetailPaneProps = {
  pr: GithubPrSummary;
  authored: boolean;
  note: string;
  triageStatus: GithubPrTriageStatus | null;
  onNoteChange: (repoFullName: string, prNumber: number, note: string) => void;
  onTriageChange: (
    repoFullName: string,
    prNumber: number,
    status: GithubPrTriageStatus | null,
  ) => void;
};

function PrDetailPane({
  pr,
  authored,
  note,
  triageStatus,
  onNoteChange,
  onTriageChange,
}: PrDetailPaneProps) {
  const accent = repoAccent(pr.repoFullName);
  const [detail, setDetail] = useState<GithubPrDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState(note);
  const [savingNote, setSavingNote] = useState(false);
  const [savingTriage, setSavingTriage] = useState(false);

  useEffect(() => {
    setDraftNote(note);
  }, [note]);

  const prSyncKey = [
    pr.checkStatus,
    pr.reviewDecision,
    pr.reviewsSummary,
    pr.unresolvedCommentCount,
    pr.headOid ?? "",
    pr.commitCount ?? 0,
  ].join("|");

  useEffect(() => {
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    void api
      .getGithubPrDetail(pr.repoFullName, pr.number)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
      })
      .catch((e) => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(String(e));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pr.repoFullName, pr.number, prSyncKey]);

  const saveNote = async (value: string) => {
    setSavingNote(true);
    try {
      const saved = await api.setGithubPrNote(pr.repoFullName, pr.number, value);
      const next = saved?.note ?? "";
      setDraftNote(next);
      onNoteChange(pr.repoFullName, pr.number, next);
    } catch (e) {
      setDetailError(String(e));
    } finally {
      setSavingNote(false);
    }
  };

  const setTriage = async (next: GithubPrTriageStatus | null) => {
    setSavingTriage(true);
    setTriageError(null);
    try {
      const saved = await api.setGithubPrTriage(
        pr.repoFullName,
        pr.number,
        next ?? "",
      );
      const resolved =
        saved?.status === "handled" || saved?.status === "complete"
          ? saved.status
          : null;
      onTriageChange(pr.repoFullName, pr.number, resolved);
    } catch (e) {
      setTriageError(String(e));
    } finally {
      setSavingTriage(false);
    }
  };

  return (
    <article
      className="gh-focus-detail"
      style={{ ["--gh-accent" as string]: accent }}
    >
      <div className="gh-focus-head">
        <div className="gh-focus-eyebrow">
          <span className="gh-repo" style={{ color: accent }}>
            {pr.repoFullName}
          </span>
          <span className="mono muted">#{pr.number}</span>
          <span
            className={`gh-role-chip${authored ? " gh-role-mine" : " gh-role-review"}`}
          >
            {authored ? "Yours" : `by ${pr.authorLogin?.trim() || "unknown"}`}
          </span>
          <span className="muted" title={fmtWhen(pr.createdAt)}>
            opened {relativeAge(pr.createdAt)}
          </span>
        </div>
        <h3 className="gh-focus-title">{pr.title}</h3>
        <div className="gh-focus-actions">
          <button
            type="button"
            className="btn"
            onClick={() => openUrl(pr.url)}
          >
            Open on GitHub
          </button>
          <button
            type="button"
            className={`btn btn-ghost gh-pr-triage${triageStatus === "handled" ? " gh-pr-triage-active" : ""}`}
            disabled={savingTriage}
            aria-pressed={triageStatus === "handled"}
            onClick={() =>
              void setTriage(triageStatus === "handled" ? null : "handled")
            }
          >
            Handled
          </button>
          <button
            type="button"
            className={`btn btn-ghost gh-pr-triage${triageStatus === "complete" ? " gh-pr-triage-active" : ""}`}
            disabled={savingTriage}
            aria-pressed={triageStatus === "complete"}
            onClick={() =>
              void setTriage(triageStatus === "complete" ? null : "complete")
            }
          >
            Complete
          </button>
        </div>
        {triageError && <p className="error-text">{triageError}</p>}
      </div>

      <div className="gh-focus-status-strip">
        <div className="gh-focus-status-cell">
          <div className="gh-focus-status-k">Checks</div>
          <div className="gh-focus-status-v">
            <span className={`gh-dot gh-dot-${checkSigClass(pr.checkStatus)}`} />
            {checkLabel(pr.checkStatus)}
          </div>
        </div>
        <div className="gh-focus-status-cell">
          <div className="gh-focus-status-k">Your action</div>
          <div className="gh-focus-status-v">
            <span
              className={`gh-dot gh-dot-${yourActionSigClass(pr, authored)}`}
            />
            {yourActionLabel(pr, authored, reviewLabel)}
          </div>
        </div>
        <div className="gh-focus-status-cell">
          <div className="gh-focus-status-k">Threads</div>
          <div className="gh-focus-status-v">
            <span
              className={`gh-dot gh-dot-${pr.unresolvedCommentCount > 0 ? "bad" : "mute"}`}
            />
            {pr.unresolvedCommentCount === 0
              ? "None open"
              : `${pr.unresolvedCommentCount} unresolved`}
          </div>
        </div>
        <div className="gh-focus-status-cell">
          <div className="gh-focus-status-k">Reviews</div>
          <div className="gh-focus-status-v">{pr.reviewsSummary || "—"}</div>
        </div>
      </div>

      <div className="gh-focus-body">
        {detailLoading && <p className="muted">Loading PR details…</p>}
        {detailError && <p className="error-text">{detailError}</p>}
        {detail && (
          <>
            <DetailReviews
              reviews={detail.reviews}
              pending={detail.pendingReviewers}
            />
            <DetailChecks checks={detail.checks} />
            <DetailThreads threads={detail.openThreads} />
            <DetailTimeline items={detail.timeline} />
          </>
        )}

        <section className="gh-detail-section gh-focus-note">
          <h3 className="gh-detail-heading">Local note</h3>
          <p className="muted gh-detail-hint">
            Stored only in TimeTrove — not sent to GitHub.
          </p>
          <textarea
            className="gh-pr-note-input"
            rows={3}
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            placeholder="Add a personal note about this PR…"
          />
          <div className="gh-pr-note-actions">
            <button
              type="button"
              className="btn"
              disabled={savingNote || draftNote.trim() === note.trim()}
              onClick={() => void saveNote(draftNote)}
            >
              {savingNote ? "Saving…" : "Save"}
            </button>
            {(note.trim() || draftNote.trim()) && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={savingNote}
                onClick={() => void saveNote("")}
              >
                Clear
              </button>
            )}
          </div>
        </section>
      </div>
    </article>
  );
}

function DetailChecks({ checks }: { checks: GithubPrCheck[] }) {
  return (
    <section className="gh-detail-section">
      <h3 className="gh-detail-heading">Checks</h3>
      {checks.length === 0 ? (
        <p className="muted">No checks reported.</p>
      ) : (
        <ul className="gh-detail-list">
          {checks.map((c, i) => (
            <li key={`${c.name}-${i}`} className="gh-detail-row">
              <span className={`gh-pill ${checkClass(c.state)}`}>
                {c.state.replace(/_/g, " ") || "—"}
              </span>
              <span className="gh-detail-primary">{c.name}</span>
              {c.description ? (
                <span className="muted gh-detail-secondary">{c.description}</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DetailReviews({
  reviews,
  pending,
}: {
  reviews: GithubPrReview[];
  pending: string[];
}) {
  return (
    <section className="gh-detail-section">
      <h3 className="gh-detail-heading">Reviews</h3>
      {reviews.length === 0 && pending.length === 0 ? (
        <p className="muted">No reviews yet.</p>
      ) : (
        <ul className="gh-detail-list">
          {reviews.map((r) => (
            <li key={r.author} className="gh-detail-row">
              <span className={`gh-pill ${reviewClass(r.state)}`}>
                {reviewStateLabel(r.state)}
              </span>
              <span className="gh-detail-primary">@{r.author}</span>
              {r.submittedAt ? (
                <span
                  className="muted gh-detail-secondary"
                  title={fmtWhen(r.submittedAt)}
                >
                  {relativeAge(r.submittedAt)}
                </span>
              ) : null}
            </li>
          ))}
          {pending.map((login) => (
            <li key={`pending-${login}`} className="gh-detail-row">
              <span className="gh-pill gh-pill-warn">Requested</span>
              <span className="gh-detail-primary">@{login}</span>
              <span className="muted gh-detail-secondary">Awaiting review</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DetailThreads({ threads }: { threads: GithubPrThread[] }) {
  return (
    <section className="gh-detail-section">
      <h3 className="gh-detail-heading">Open threads</h3>
      {threads.length === 0 ? (
        <p className="muted">No open review threads.</p>
      ) : (
        <ul className="gh-detail-list">
          {threads.map((t, i) => (
            <li
              key={`${t.path}-${t.line ?? "n"}-${i}`}
              className="gh-detail-thread"
            >
              <div className="gh-detail-row">
                <span className="gh-detail-primary">@{t.author}</span>
                <span className="muted gh-detail-secondary mono">
                  {t.path}
                  {t.line != null ? `:${t.line}` : ""}
                </span>
              </div>
              {t.body ? <p className="gh-thread-body">{t.body}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DetailTimeline({ items }: { items: GithubPrTimelineItem[] }) {
  return (
    <section className="gh-detail-section">
      <h3 className="gh-detail-heading">Timeline</h3>
      {items.length === 0 ? (
        <p className="muted">No timeline events.</p>
      ) : (
        <ol className="gh-timeline">
          {items.map((item, i) => (
            <li
              key={`${item.kind}-${item.at}-${i}`}
              className="gh-timeline-item"
            >
              <span className="gh-timeline-dot" aria-hidden />
              <div className="gh-timeline-body">
                <div className="gh-timeline-meta">
                  <span className="gh-timeline-when" title={fmtWhen(item.at)}>
                    {fmtWhen(item.at)}
                  </span>
                  <span className="gh-pill gh-pill-muted">
                    {timelineKindLabel(item.kind)}
                  </span>
                  {item.actor ? (
                    <span className="muted">@{item.actor}</span>
                  ) : null}
                </div>
                <p className="gh-timeline-summary">{item.summary}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function CommitRow({ commit }: { commit: GithubCommitSummary }) {
  const accent = repoAccent(commit.repoFullName);
  const short = commit.sha.slice(0, 7);
  return (
    <button
      type="button"
      className="gh-commit-row"
      style={{ ["--gh-accent" as string]: accent }}
      onClick={() => openUrl(commit.url)}
    >
      <span className="gh-pr-accent" aria-hidden />
      <span className="gh-commit-main">
        <span className="gh-commit-msg">{commit.message || "(no message)"}</span>
        <span className="gh-pr-meta">
          <span className="gh-repo" style={{ color: accent }}>
            {commit.repoFullName}
          </span>
          <span className="muted">·</span>
          <span className="mono muted">{short}</span>
          <span className="muted">·</span>
          <span className="muted" title={fmtWhen(commit.committedAt)}>
            {relativeAge(commit.committedAt)}
          </span>
        </span>
      </span>
    </button>
  );
}

function Lane({
  title,
  count,
  needs,
  empty,
  children,
}: {
  title: string;
  count: number;
  needs?: boolean;
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className={`gh-lane${needs ? " gh-lane-needs" : ""}`}>
      <div className="gh-lane-head">
        <h3>{title}</h3>
        <span className="mono muted">{count}</span>
      </div>
      {count === 0 ? (
        <p className="gh-lane-empty muted">{empty}</p>
      ) : (
        <div className="gh-lane-rows">{children}</div>
      )}
    </section>
  );
}

export function GitHubPanel() {
  const [digest, setDigest] = useState<GithubActivityDigest | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [triage, setTriage] = useState<Record<string, GithubPrTriageStatus>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const loadNotes = useCallback(async () => {
    try {
      const list = await api.listGithubPrNotes();
      setNotes(notesMapFromList(list));
    } catch {
      // Notes are optional UX; don't block the activity list.
    }
  }, []);

  const loadTriage = useCallback(async () => {
    try {
      const list = await api.listGithubPrTriage();
      setTriage(triageMapFromList(list));
    } catch {
      // Triage is optional UX; don't block the activity list.
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const d = await api.getGithubActivity();
      setDigest(d);
      setError(d?.lastError ?? null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadNotes();
    void loadTriage();
  }, [load, loadNotes, loadTriage]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen("github-activity-updated", () => {
      void load();
      void loadTriage();
    })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [load, loadTriage]);

  const onRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const d = await api.refreshGithubActivity();
      setDigest(d);
      setError(d?.lastError ?? null);
      void loadTriage();
    } catch (e) {
      setError(String(e));
      void load();
    } finally {
      setRefreshing(false);
    }
  };

  const onNoteChange = (repoFullName: string, prNumber: number, note: string) => {
    setNotes((prev) => {
      const next = { ...prev };
      const key = noteKey(repoFullName, prNumber);
      if (note.trim()) next[key] = note;
      else delete next[key];
      return next;
    });
  };

  const onTriageChange = (
    repoFullName: string,
    prNumber: number,
    status: GithubPrTriageStatus | null,
  ) => {
    setTriage((prev) => {
      const next = { ...prev };
      const key = noteKey(repoFullName, prNumber);
      if (status) next[key] = status;
      else delete next[key];
      return next;
    });
  };

  const clearNote = async (repoFullName: string, prNumber: number) => {
    try {
      await api.setGithubPrNote(repoFullName, prNumber, "");
      onNoteChange(repoFullName, prNumber, "");
    } catch {
      // Optional UX.
    }
  };

  const authored = digest?.authoredPrs;
  const review = digest?.reviewPrs;
  const commits = digest?.recentCommits ?? [];
  const username = digest?.username ?? "";

  const { needs, waiting, authoredKeys } = useMemo(
    () => partitionLanes(authored ?? [], review ?? [], username),
    [authored, review, username],
  );

  const expandedPr = useMemo(() => {
    if (!expandedKey) return null;
    return (
      needs.find((p) => prKey(p.repoFullName, p.number) === expandedKey) ??
      waiting.find((p) => prKey(p.repoFullName, p.number) === expandedKey) ??
      null
    );
  }, [expandedKey, needs, waiting]);

  const toggleExpand = (key: string) => {
    setExpandedKey((prev) => (prev === key ? null : key));
  };

  const renderRow = (pr: GithubPrSummary, inNeedsLane: boolean) => {
    const key = prKey(pr.repoFullName, pr.number);
    const mine = isAuthored(pr, authoredKeys, username);
    return (
      <CompactPrRow
        key={key}
        pr={pr}
        authored={mine}
        inNeedsLane={inNeedsLane}
        selected={expandedKey === key}
        note={notes[key] ?? ""}
        triageStatus={triage[key] ?? null}
        onSelect={() => toggleExpand(key)}
        onClearNote={() => void clearNote(pr.repoFullName, pr.number)}
        onTriageChange={onTriageChange}
      />
    );
  };

  return (
    <div className="github">
      <div className="github-toolbar">
        <div>
          <h2 className="github-heading">GitHub</h2>
          <p className="github-sync-meta muted">
            {digest?.username ? `@${digest.username} · ` : null}
            Last synced {fmtWhen(digest?.lastSyncedAt ?? digest?.fetchedAt)}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={refreshing || loading}
          onClick={() => void onRefresh()}
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && <p className="error-text">{error}</p>}

      {loading && !digest ? (
        <p className="github-empty">Loading GitHub activity…</p>
      ) : (
        <>
          <div className="gh-stats">
            <div className={`gh-stat${needs.length > 0 ? " gh-stat-hot" : ""}`}>
              <div className="gh-stat-n mono">{needs.length}</div>
              <div className="gh-stat-l">Need you now</div>
            </div>
            <div className="gh-stat">
              <div className="gh-stat-n mono">{waiting.length}</div>
              <div className="gh-stat-l">Waiting on others</div>
            </div>
            <div className="gh-stat">
              <div className="gh-stat-n mono">{authored?.length ?? 0}</div>
              <div className="gh-stat-l">Your open PRs</div>
            </div>
            <div className="gh-stat">
              <div className="gh-stat-n mono">{review?.length ?? 0}</div>
              <div className="gh-stat-l">Review requests</div>
            </div>
          </div>

          <div className="gh-board">
            <Lane
              title="Needs you"
              count={needs.length}
              needs
              empty="Nothing needs your attention."
            >
              {needs.map((pr) => renderRow(pr, true))}
            </Lane>
            <Lane
              title="Waiting on others"
              count={waiting.length}
              empty="No PRs waiting on others."
            >
              {waiting.map((pr) => renderRow(pr, false))}
            </Lane>
          </div>

          {expandedPr && (
            <PrDetailPane
              key={prKey(expandedPr.repoFullName, expandedPr.number)}
              pr={expandedPr}
              authored={isAuthored(expandedPr, authoredKeys, username)}
              note={
                notes[prKey(expandedPr.repoFullName, expandedPr.number)] ?? ""
              }
              triageStatus={
                triage[prKey(expandedPr.repoFullName, expandedPr.number)] ??
                null
              }
              onNoteChange={onNoteChange}
              onTriageChange={onTriageChange}
            />
          )}

          <details className="gh-commits">
            <summary>
              Recent commits
              <span className="mono muted">{commits.length}</span>
            </summary>
            {commits.length === 0 ? (
              <p className="github-empty">
                No recent commits found for your account.
              </p>
            ) : (
              <div className="github-list">
                {commits.map((c) => (
                  <CommitRow key={`${c.repoFullName}-${c.sha}`} commit={c} />
                ))}
              </div>
            )}
          </details>
        </>
      )}
    </div>
  );
}
