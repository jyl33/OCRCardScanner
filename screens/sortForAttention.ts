import { QueueItem } from "../storage/captureQueue";
import { getMissingFields } from "./missingFields";

function isSortable(item: QueueItem): boolean {
  return (item.status === "ready" || item.status === "confirmed") && !!item.record;
}

// Lower sorts first. Missing-field cards always sort ahead of complete
// ones regardless of nominal confidence — a card can score high
// confidence while still missing a field the score doesn't weight (e.g.
// cardNumber/variety, see engine/normalize.ts's scoreFieldCompleteness) —
// but within each of those two bands, ordered by ascending confidence.
function attentionSortKey(item: QueueItem): number {
  const confidence = item.record!.meta.confidence;
  const hasMissingFields = getMissingFields(item.record!).length > 0;
  return hasMissingFields ? confidence - 1 : confidence;
}

/**
 * Worst-confidence-first, missing fields first of all, so a dealer working
 * through a big batch sees what needs attention without scrolling past
 * everything that already read cleanly. Cards still being read or that
 * failed to read at all aren't comparable on confidence, so they keep
 * their normal capture order underneath.
 *
 * Shared between CaptureQueueList (what's actually shown on screen) and
 * AppNavigator's Prev/Next pager (what order Review pages through) — they
 * used to compute this independently, which meant Prev/Next silently paged
 * through capture order while the Queue screen displayed attention order,
 * so tapping a card near the top of the list and hitting Next jumped to a
 * card that didn't match what was visually below it.
 */
export function sortForAttention(items: QueueItem[]): QueueItem[] {
  const sortable = items.filter(isSortable).sort((a, b) => attentionSortKey(a) - attentionSortKey(b));
  const rest = items.filter((item) => !isSortable(item));
  return [...sortable, ...rest];
}
