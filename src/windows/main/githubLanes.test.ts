import { describe, expect, it } from "vitest";
import type { GithubPrSummary } from "../../shared/types";
import { partitionLanes } from "./githubLanes";

function pr(
  partial: Partial<GithubPrSummary> &
    Pick<GithubPrSummary, "number" | "title" | "repoFullName">,
): GithubPrSummary {
  return {
    url: `https://github.com/${partial.repoFullName}/pull/${partial.number}`,
    createdAt: "2026-03-01T12:00:00Z",
    checkStatus: "SUCCESS",
    reviewDecision: "REVIEW_REQUIRED",
    unresolvedCommentCount: 0,
    reviewsSummary: "0 of 1",
    needsMyReview: false,
    ...partial,
  };
}

describe("GitHub attention lanes", () => {
  it("puts review-requested PRs in Needs you", () => {
    const authored = [
      pr({ number: 1, title: "Mine waiting", repoFullName: "a/b" }),
    ];
    const review = [
      pr({
        number: 2,
        title: "Needs review",
        repoFullName: "a/b",
        authorLogin: "alex",
        needsMyReview: true,
      }),
    ];
    const { needs, waiting } = partitionLanes(authored, review, "mzbrau");
    expect(needs.map((p) => p.number)).toEqual([2]);
    expect(waiting.map((p) => p.number)).toEqual([1]);
  });

  it("flags authored PRs with changes, failing checks, or open threads", () => {
    const authored = [
      pr({
        number: 1,
        title: "Changes",
        repoFullName: "a/b",
        reviewDecision: "CHANGES_REQUESTED",
      }),
      pr({
        number: 2,
        title: "Failing",
        repoFullName: "a/b",
        checkStatus: "FAILURE",
      }),
      pr({
        number: 3,
        title: "Threads",
        repoFullName: "a/b",
        unresolvedCommentCount: 2,
      }),
      pr({
        number: 4,
        title: "Waiting",
        repoFullName: "a/b",
        reviewDecision: "REVIEW_REQUIRED",
      }),
    ];
    const { needs, waiting } = partitionLanes(authored, [], "mzbrau");
    expect(needs.map((p) => p.number).sort()).toEqual([1, 2, 3]);
    expect(waiting.map((p) => p.number)).toEqual([4]);
  });

  it("prefers needsMyReview when a PR appears in both lists", () => {
    const authored = [
      pr({
        number: 9,
        title: "Both",
        repoFullName: "a/b",
        needsMyReview: false,
      }),
    ];
    const review = [
      pr({
        number: 9,
        title: "Both",
        repoFullName: "a/b",
        authorLogin: "mzbrau",
        needsMyReview: true,
      }),
    ];
    const { needs, waiting } = partitionLanes(authored, review, "mzbrau");
    expect(needs).toHaveLength(1);
    expect(needs[0]?.needsMyReview).toBe(true);
    expect(waiting).toHaveLength(0);
  });
});
