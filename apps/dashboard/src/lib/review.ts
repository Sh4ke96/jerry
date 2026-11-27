import type { ReviewState } from '@jerry/contracts';

/**
 * Claude's reason for each finding the current fix plan leaves unfixed, by finding ID. The current
 * fix plan is the latest round's; a review without one gives no reasons.
 */
export function notFixedReasons(review: ReviewState | null): Map<string, string> {
  const left = review?.rounds.at(-1)?.fixPlan?.notFixed ?? [];
  return new Map(left.map((entry) => [entry.finding, entry.reason]));
}
