import type { GithubPrSummary } from "../../shared/types";

export function prKey(repo: string, number: number): string {
  return `${repo}#${number}`;
}

export function isAuthored(
  pr: GithubPrSummary,
  authoredKeys: Set<string>,
  username: string,
): boolean {
  if (authoredKeys.has(prKey(pr.repoFullName, pr.number))) return true;
  const author = pr.authorLogin?.trim();
  if (author && username && author.toLowerCase() === username.toLowerCase()) {
    return true;
  }
  return false;
}

export function needsAttention(pr: GithubPrSummary, authored: boolean): boolean {
  if (pr.needsMyReview) return true;
  if (!authored) return false;
  const decision = pr.reviewDecision.toUpperCase();
  if (decision === "CHANGES_REQUESTED") return true;
  const checks = pr.checkStatus.toUpperCase();
  if (checks === "FAILURE" || checks === "ERROR") return true;
  if (pr.unresolvedCommentCount > 0) return true;
  return false;
}

export function attentionWhy(
  pr: GithubPrSummary,
  authored: boolean,
): string | null {
  if (pr.needsMyReview) return "Review requested";
  if (!authored) return null;
  if (pr.reviewDecision.toUpperCase() === "CHANGES_REQUESTED") {
    return "Changes requested";
  }
  const checks = pr.checkStatus.toUpperCase();
  if (checks === "FAILURE" || checks === "ERROR") return "Checks failing";
  if (pr.unresolvedCommentCount > 0) {
    return pr.unresolvedCommentCount === 1
      ? "1 open thread"
      : `${pr.unresolvedCommentCount} open threads`;
  }
  return null;
}

export function waitingWhy(
  pr: GithubPrSummary,
  authored: boolean,
): string | null {
  if (!authored) return null;
  if (pr.reviewDecision.toUpperCase() === "REVIEW_REQUIRED") {
    return "Awaiting review";
  }
  if (pr.reviewDecision.toUpperCase() === "APPROVED") {
    return "Approved";
  }
  return null;
}

export function unionPrs(
  authored: GithubPrSummary[],
  review: GithubPrSummary[],
): GithubPrSummary[] {
  const map = new Map<string, GithubPrSummary>();
  for (const pr of authored) {
    map.set(prKey(pr.repoFullName, pr.number), pr);
  }
  for (const pr of review) {
    const key = prKey(pr.repoFullName, pr.number);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, pr);
      continue;
    }
    // Prefer review copy so needsMyReview wins when both lists contain the PR.
    map.set(key, {
      ...existing,
      ...pr,
      needsMyReview: existing.needsMyReview || pr.needsMyReview,
      authorLogin: pr.authorLogin?.trim()
        ? pr.authorLogin
        : existing.authorLogin,
    });
  }
  return [...map.values()];
}

export function partitionLanes(
  authored: GithubPrSummary[],
  review: GithubPrSummary[],
  username: string,
): {
  needs: GithubPrSummary[];
  waiting: GithubPrSummary[];
  authoredKeys: Set<string>;
} {
  const authoredKeys = new Set(
    authored.map((p) => prKey(p.repoFullName, p.number)),
  );
  const all = unionPrs(authored, review);
  const needs: GithubPrSummary[] = [];
  const waiting: GithubPrSummary[] = [];
  for (const pr of all) {
    const mine = isAuthored(pr, authoredKeys, username);
    if (needsAttention(pr, mine)) needs.push(pr);
    else waiting.push(pr);
  }
  const byCreatedDesc = (a: GithubPrSummary, b: GithubPrSummary) =>
    b.createdAt.localeCompare(a.createdAt);
  needs.sort(byCreatedDesc);
  waiting.sort(byCreatedDesc);
  return { needs, waiting, authoredKeys };
}

export function yourActionLabel(
  pr: GithubPrSummary,
  authored: boolean,
  reviewFallback: (decision: string) => string,
): string {
  if (pr.needsMyReview) return "Review requested";
  if (authored && pr.reviewDecision.toUpperCase() === "CHANGES_REQUESTED") {
    return "Address changes";
  }
  if (authored && pr.unresolvedCommentCount > 0) return "Resolve threads";
  if (authored) {
    const checks = pr.checkStatus.toUpperCase();
    if (checks === "FAILURE" || checks === "ERROR") return "Fix checks";
    if (pr.reviewDecision.toUpperCase() === "REVIEW_REQUIRED") {
      return "Waiting on reviewers";
    }
    if (pr.reviewDecision.toUpperCase() === "APPROVED") return "Ready";
  }
  return reviewFallback(pr.reviewDecision);
}

export function yourActionSigClass(
  pr: GithubPrSummary,
  authored: boolean,
): string {
  if (pr.needsMyReview) return "action";
  if (authored && pr.reviewDecision.toUpperCase() === "CHANGES_REQUESTED") {
    return "bad";
  }
  if (authored && pr.unresolvedCommentCount > 0) return "bad";
  if (authored) {
    const checks = pr.checkStatus.toUpperCase();
    if (checks === "FAILURE" || checks === "ERROR") return "bad";
    if (pr.reviewDecision.toUpperCase() === "REVIEW_REQUIRED") return "warn";
    if (pr.reviewDecision.toUpperCase() === "APPROVED") return "ok";
  }
  switch (pr.reviewDecision.toUpperCase()) {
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
