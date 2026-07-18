import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { useNavigation } from "@react-navigation/native";
import { useLayoutEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  LayoutAnimation,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";

import { QueueItem } from "../storage/captureQueue";
import { getMissingFields } from "./missingFields";
import { QueueFooter } from "./QueueFooter";
import { sortForAttention } from "./sortForAttention";

// Row height is one constant applied to every row, never computed per-row
// from actual content — that's what keeps scroll rhythm uniform regardless
// of which optional state (AI-assisted, confirmed, quick-confirm, a wrapped
// 2-line title) a given card is in. Optional state is communicated via
// icon/badge within these fixed slots, never by adding/removing text lines.
const THUMBNAIL_SIZE = 64;
const TITLE_LINE_HEIGHT = 20;
const TITLE_SLOT_HEIGHT = TITLE_LINE_HEIGHT * 2; // reserved for up to 2 lines, even when the title only needs 1
const METADATA_LINE_HEIGHT = 18;
const METADATA_SLOT_HEIGHT = METADATA_LINE_HEIGHT; // always exactly 1 line
const ROW_VERTICAL_BREATHING_ROOM = 10; // top + bottom, centered via alignItems rather than padding
const ROW_HEIGHT = Math.max(THUMBNAIL_SIZE, TITLE_SLOT_HEIGHT + METADATA_SLOT_HEIGHT) + ROW_VERTICAL_BREATHING_ROOM * 2;
const STATUS_SLOT_WIDTH = 28;

// Custom, not LayoutAnimation.Presets.easeInEaseOut — the presets default to
// ~300ms and animate newly created/removed views with an opacity fade.
// The native header button gets torn down and rebuilt on every Edit/Cancel
// toggle (see the useLayoutEffect below calling navigation.setOptions), so
// that fade was making it visibly grey out instead of a snappy swap. Update
// -only (no create/delete entry) skips that fade entirely, and a shorter
// duration makes the row/confirm-bar swap itself feel quicker.
const EDIT_MODE_TRANSITION = {
  duration: 180,
  update: { type: LayoutAnimation.Types.easeInEaseOut },
};

function selectingSubtitle(item: QueueItem): string {
  if (item.status === "processing") return "Reading label…";
  if (item.status === "failed") return `Couldn't read: ${item.errorMessage}`;
  if (!item.record) return "";
  const grade = item.record.grade ? `PSA ${item.record.grade}` : "Grade unknown";
  const variety = item.record.variety ? ` · ${item.record.variety}` : "";
  const confirmed = item.status === "confirmed" ? " · Confirmed" : "";
  return `${grade}${variety}${confirmed}`;
}

function rowTitleText(item: QueueItem): string {
  if (item.status === "processing") return "Reading label…";
  if (item.status === "failed") return "Couldn't read label";
  if (!item.record) return "";
  // Filtered, not a raw template literal — a card missing year and/or brand
  // (see getMissingFields) would otherwise leave a leading/doubled space
  // baked into the title itself before the subject name.
  return [item.record.year, item.record.brand, item.record.subject].filter(Boolean).join(" ");
}

// Count-based truncation, not numberOfLines+ellipsis — an ellipsis can cut a
// field name mid-word ("Grade L..."). Capping at 2 shown + "+N more" always
// breaks at a word boundary regardless of how many fields are missing.
function formatMissingFieldsWarning(missing: string[]): string {
  const shown = missing.slice(0, 2).map((field) => field.toLowerCase());
  const remaining = missing.length - shown.length;
  return `Missing ${shown.join(", ")}${remaining > 0 ? ` +${remaining} more` : ""}`;
}

// One line, always — a missing-field warning takes priority over the normal
// Grade · Variant summary (never both at once, so this never grows past 1
// line's worth of reserved space). "Confirmed"/"Quick Confirm" are
// deliberately NOT part of this text: that state lives in the status icon
// slot instead, so it can't change this line's content or the row's height.
function rowMetadata(item: QueueItem): { text: string; warning: boolean } {
  if (item.status === "processing") return { text: "", warning: false };
  if (item.status === "failed") return { text: item.errorMessage ?? "Tap to retake", warning: true };
  if (!item.record) return { text: "", warning: false };

  const missing = getMissingFields(item.record);
  if (missing.length > 0) return { text: formatMissingFieldsWarning(missing), warning: true };

  const parts = [item.record.grade ? `PSA ${item.record.grade}` : "Grade unknown", item.record.variety].filter(
    (part): part is string => !!part
  );
  return { text: parts.join(" · "), warning: false };
}

function needsReviewMessage(count: number): string {
  if (count === 1) return "1 card missing info";
  return `${count} cards missing info`;
}

interface CaptureQueueListProps {
  items: QueueItem[];
  onReview: (item: QueueItem) => void;
  onRetake: (item: QueueItem) => void;
  onDiscard: (item: QueueItem) => void;
  /** Called after a successful export (CSV or Sheets) with the exported items — commits them to history and clears the queue. */
  onExportComplete: (items: QueueItem[]) => Promise<void>;
  /** Inline confirm for a single ready item, no edits. */
  onQuickConfirm: (item: QueueItem) => Promise<void>;
  /** Bulk-confirms every ready item passed in (already filtered to ones with no missing fields). */
  onConfirmAllReady: (items: QueueItem[]) => Promise<void>;
  /** Reverts a single confirmed card back to "ready" — tapping the status circle toggles it. */
  onUnconfirm: (item: QueueItem) => Promise<void>;
  /** Reverts every confirmed item passed in back to "ready". */
  onUnconfirmAll: (items: QueueItem[]) => Promise<void>;
  /** Bulk "Fix with AI" for every ready item passed in (already filtered to ones with a missing field). */
  onFixAllWithAi: (items: QueueItem[]) => Promise<void>;
}

export function CaptureQueueList({
  items,
  onReview,
  onRetake,
  onDiscard,
  onExportComplete,
  onQuickConfirm,
  onConfirmAllReady,
  onUnconfirm,
  onUnconfirmAll,
  onFixAllWithAi,
}: CaptureQueueListProps) {
  const navigation = useNavigation();
  const tabBarHeight = useBottomTabBarHeight();
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isFixingAll, setIsFixingAll] = useState(false);

  const sortedItems = useMemo(() => sortForAttention(items), [items]);

  const confirmedItems = items.filter((item) => item.status === "confirmed");
  const readyItems = items.filter((item) => item.status === "ready");
  const readyCompleteItems = readyItems.filter((item) => item.record && getMissingFields(item.record).length === 0);
  const readyIncompleteItems = readyItems.filter((item) => item.record && getMissingFields(item.record).length > 0);
  const readyIncompleteCount = readyIncompleteItems.length;

  async function handleFixAllWithAi() {
    setIsFixingAll(true);
    try {
      await onFixAllWithAi(readyIncompleteItems);
    } finally {
      setIsFixingAll(false);
    }
  }

  function stopSelecting() {
    LayoutAnimation.configureNext(EDIT_MODE_TRANSITION);
    setIsSelecting(false);
    setSelectedIds(new Set());
  }

  function startSelecting() {
    LayoutAnimation.configureNext(EDIT_MODE_TRANSITION);
    setIsSelecting(true);
  }

  // Same pattern as ScanHistory's Edit/Cancel toggle — injected into the
  // native header (left side; the gear icon from AppNavigator owns the
  // right) via setOptions since it depends on this screen's own state.
  // configureNext (above) is what animates the swap — normal row layout,
  // confirm/needs-review bars, and the select-all row are structurally
  // different views, not a style tween, so this is what makes React
  // Native cross-fade/slide the change instead of an instant hard cut.
  useLayoutEffect(() => {
    // Nothing to select with an empty queue — Cancel (while already
    // selecting) always stays enabled regardless, so toggling out of edit
    // mode never gets stuck just because the last item was discarded mid-edit.
    const canEnterEdit = isSelecting || items.length > 0;
    navigation.setOptions({
      headerLeft: () => (
        // activeOpacity=1 — TouchableOpacity's own built-in press-dim
        // animation is a separate system from LayoutAnimation, and this
        // button gets torn down and rebuilt (via setOptions) on every tap,
        // which the dim-then-restore animation doesn't always survive
        // cleanly. Disabling that built-in feedback entirely (not just
        // tuning LayoutAnimation) is what actually stops it getting stuck
        // grey.
        <TouchableOpacity
          onPress={() => (isSelecting ? stopSelecting() : startSelecting())}
          hitSlop={8}
          activeOpacity={1}
          disabled={!canEnterEdit}
        >
          <Text style={[styles.headerButtonText, !canEnterEdit && styles.headerButtonTextDisabled]}>
            {isSelecting ? "Cancel" : "Edit"}
          </Text>
        </TouchableOpacity>
      ),
    });
  }, [navigation, isSelecting, items.length]);

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  const allSelected = items.length > 0 && items.every((item) => selectedIds.has(item.id));

  function toggleSelectAll() {
    setSelectedIds(allSelected ? new Set() : new Set(items.map((item) => item.id)));
  }

  function handleDiscardSelected() {
    const selectedItems = items.filter((item) => selectedIds.has(item.id));
    const count = selectedItems.length;
    Alert.alert("Discard Cards", `Remove ${count} card${count > 1 ? "s" : ""} from the queue?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: async () => {
          for (const item of selectedItems) {
            await onDiscard(item);
          }
          stopSelecting();
        },
      },
    ]);
  }

  return (
    <View style={styles.container}>
      {items.length === 0 ? (
        <Text style={styles.empty}>Queue is empty.</Text>
      ) : (
        <FlatList
          style={styles.list}
          data={sortedItems}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            // Horizontal padding lives here now, not on `list`/`listContent`
            // — moved so rows (below) can span full width edge-to-edge and
            // have their own selected-state background cover the whole row
            // instead of stopping at a list-level gutter. This wrapper
            // keeps the header content's inset the same as before.
            <View style={styles.headerContent}>
              {isSelecting ? (
                <View style={styles.selectAllRow}>
                  <TouchableOpacity style={styles.selectAllButton} onPress={toggleSelectAll}>
                    <Text style={styles.selectAllText}>{allSelected ? "Deselect All" : "Select All"}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  {/* Always two buttons, always this same row — never a
                      single full-width button, never absent. Confirm All
                      Ready acts on whatever's ready-and-complete; Unconfirm
                      All acts on whatever's confirmed. Either can be at 0
                      (dimmed + disabled, not removed) without changing the
                      row's shape. The "N need review" count that used to be
                      appended as inline text (which could wrap the label to
                      a 2nd line) is now a badge overlaid on the Confirm
                      button instead. */}
                  <View style={[styles.section, styles.confirmBarRow]}>
                    <View style={styles.confirmBarBadgeWrapper}>
                      <TouchableOpacity
                        style={[styles.confirmAllButton, readyCompleteItems.length === 0 && styles.headerButtonDisabled]}
                        onPress={() => onConfirmAllReady(readyCompleteItems)}
                        disabled={readyCompleteItems.length === 0}
                      >
                        <Text style={styles.confirmAllButtonText}>Confirm All Ready ({readyCompleteItems.length})</Text>
                      </TouchableOpacity>
                      {readyIncompleteCount > 0 && (
                        <View style={styles.reviewBadge}>
                          <Text style={styles.reviewBadgeText}>{readyIncompleteCount}</Text>
                        </View>
                      )}
                    </View>
                    <TouchableOpacity
                      style={[
                        styles.unconfirmAllButton,
                        styles.confirmBarButton,
                        confirmedItems.length === 0 && styles.headerButtonDisabled,
                      ]}
                      onPress={() => onUnconfirmAll(confirmedItems)}
                      disabled={confirmedItems.length === 0}
                    >
                      <Text style={styles.unconfirmAllButtonText}>Unconfirm All ({confirmedItems.length})</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Conditionally mounted, unlike the confirm bar above —
                      an empty reserved-but-invisible bar here read as dead
                      space when nothing needs review, so this one collapses
                      away entirely instead of just emptying its content. */}
                  {readyIncompleteItems.length > 0 && (
                    <View style={styles.needsReviewBar}>
                      <View style={styles.needsReviewLeft}>
                        <Text style={styles.needsReviewIcon}>⚠</Text>
                        <Text style={styles.needsReviewText} numberOfLines={2}>
                          {needsReviewMessage(readyIncompleteItems.length)}
                        </Text>
                      </View>
                      <TouchableOpacity onPress={handleFixAllWithAi} disabled={isFixingAll} hitSlop={8}>
                        {isFixingAll ? (
                          <ActivityIndicator size="small" />
                        ) : (
                          <Text style={styles.needsReviewLink}>✨ Fix with AI</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}
            </View>
          }
          renderItem={({ item }) => {
            const aiFixed = (item.aiFixedFields?.length ?? 0) > 0;

            if (isSelecting) {
              const selected = selectedIds.has(item.id);
              return (
                <TouchableOpacity
                  style={[styles.row, selected && styles.rowSelected]}
                  onPress={() => toggleSelected(item.id)}
                >
                  <View style={styles.selectionSlot}>
                    {selected ? (
                      <View style={styles.selectionCircleSelected}>
                        <Text style={styles.selectionCheck}>✓</Text>
                      </View>
                    ) : (
                      <View style={styles.selectionCircle} />
                    )}
                  </View>
                  {/* thumbnailWrapper, not the bare thumbnail style — this is
                      what gives the thumbnail its marginRight to the text
                      block; using the bare style here is what was leaving
                      the thumbnail and title flush against each other. */}
                  <View style={styles.thumbnailWrapper}>
                    <Image source={{ uri: item.imageUri }} style={styles.thumbnail} resizeMode="cover" />
                  </View>
                  <View style={styles.textBlock}>
                    <View style={styles.titleSlot}>
                      <Text style={styles.rowTitle} numberOfLines={2}>
                        {rowTitleText(item)}
                      </Text>
                    </View>
                    <View style={styles.metadataSlot}>
                      <Text style={styles.rowSubtitle} numberOfLines={1}>
                        {selectingSubtitle(item)}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            }

            const canReview = (item.status === "ready" || item.status === "confirmed") && !!item.record;
            const missingCount = item.record ? getMissingFields(item.record).length : 0;
            const metadata = rowMetadata(item);

            return (
              <View style={styles.row}>
                <View style={styles.thumbnailWrapper}>
                  {canReview ? (
                    <TouchableOpacity onPress={() => onReview(item)}>
                      <Image source={{ uri: item.imageUri }} style={styles.thumbnail} resizeMode="cover" />
                    </TouchableOpacity>
                  ) : (
                    <Image source={{ uri: item.imageUri }} style={styles.thumbnail} resizeMode="cover" />
                  )}
                  {aiFixed && (
                    <View style={styles.aiBadge}>
                      <Text style={styles.aiBadgeText}>✨</Text>
                    </View>
                  )}
                </View>

                <View style={styles.textBlock}>
                  {canReview ? (
                    <TouchableOpacity onPress={() => onReview(item)} style={styles.titleSlot}>
                      <Text style={styles.rowTitle} numberOfLines={2}>
                        {rowTitleText(item)}
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.titleSlot}>
                      <Text style={styles.rowTitle} numberOfLines={2}>
                        {rowTitleText(item)}
                      </Text>
                    </View>
                  )}
                  <View style={styles.metadataSlot}>
                    <Text style={metadata.warning ? styles.missingText : styles.rowSubtitle} numberOfLines={1}>
                      {metadata.text}
                    </Text>
                  </View>
                </View>

                <View style={styles.statusSlot}>
                  {item.status === "processing" && <ActivityIndicator size="small" />}
                  {item.status === "failed" && (
                    <TouchableOpacity onPress={() => onRetake(item)} hitSlop={8}>
                      <Text style={styles.retakeIcon}>↻</Text>
                    </TouchableOpacity>
                  )}
                  {/* Two states only, driven by a single confirmed flag — Quick
                      Confirm is just a faster path to the same "confirmed"
                      end state, so it gets no icon of its own. A pending
                      card with missing fields still shows the empty circle
                      (reserved space, consistent look); it just isn't
                      tappable until it has no missing fields. Tapping the
                      circle toggles between the two states either way —
                      pending → confirmed, or confirmed → back to pending
                      (unconfirm; the card stays in the queue either way). */}
                  {item.status === "ready" &&
                    (missingCount === 0 ? (
                      <TouchableOpacity onPress={() => onQuickConfirm(item)} hitSlop={8}>
                        <View style={styles.pendingCircle} />
                      </TouchableOpacity>
                    ) : (
                      <View style={styles.pendingCircle} />
                    ))}
                  {item.status === "confirmed" && (
                    <TouchableOpacity onPress={() => onUnconfirm(item)} hitSlop={8}>
                      <View style={styles.confirmedCircle}>
                        <Text style={styles.confirmedCheck}>✓</Text>
                      </View>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          }}
        />
      )}

      {/* Always rendered while selecting, regardless of selection count —
          never conditionally mounted, so the list doesn't jump when the
          first card gets selected or the last one gets deselected. Only
          color/label/enabled-state change between 0 and 1+ selected. */}
      {isSelecting && (
        <View style={styles.deleteBar}>
          <TouchableOpacity
            style={[styles.deleteBarButton, selectedIds.size === 0 && styles.deleteBarButtonInert]}
            onPress={handleDiscardSelected}
            disabled={selectedIds.size === 0}
          >
            <Text style={[styles.deleteBarButtonText, selectedIds.size === 0 && styles.deleteBarButtonTextInert]}>
              Discard {selectedIds.size} card{selectedIds.size === 1 ? "" : "s"}.
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Persistent — never conditionally mounted on confirmedItems.length,
          unlike the old in-header export section this replaced (see
          QueueFooter.tsx). Hidden only in multi-select mode (where deleteBar
          takes this space instead) or on a genuinely empty queue.
          KeyboardStickyView (react-native-keyboard-controller), not
          KeyboardAvoidingView or a manual Keyboard-listener + padding hack —
          both prior approaches drove the footer's position from a JS-thread
          tween that only approximated the keyboard's native animation, which
          either lagged behind it or left a gap once the keyboard settled.
          KeyboardStickyView is driven by the same native-thread keyboard
          animation frame-by-frame (via reanimated), so it moves in lockstep
          with the keyboard instead of chasing it.
          offset.opened compensates for this screen sitting above the bottom
          tab bar: KeyboardStickyView's translateY assumes the view's resting
          bottom edge is flush with the true screen bottom, but this
          container's bottom edge already sits `tabBarHeight` above that (the
          tab bar occupies that space at rest). Without the offset, it
          overshoots by exactly `tabBarHeight` when the keyboard opens,
          leaving a transparent gap between the footer and the keyboard. */}
      {!isSelecting && items.length > 0 && (
        <KeyboardStickyView offset={{ opened: tabBarHeight }}>
          <QueueFooter confirmedItems={confirmedItems} totalCount={items.length} onExported={onExportComplete} />
        </KeyboardStickyView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  // flex: 1 so the list shares the column with the persistent footer below
  // it instead of trying to take unbounded height. No horizontal padding
  // here (or on listContent) anymore — moved onto `row` and `headerContent`
  // instead, so each row spans full width edge-to-edge and a selected row's
  // background covers the whole row rather than stopping at a list-level
  // gutter, with the inset now coming from padding inside the row itself.
  list: { flex: 1 },
  // Preserves the header content's previous inset now that list/listContent
  // no longer provide it.
  headerContent: { paddingHorizontal: 16 },
  headerButtonText: { color: "#3366cc", fontSize: 16, paddingLeft: 12 },
  headerButtonTextDisabled: { color: "#b3b3b3" },
  empty: { textAlign: "center", color: "#888", marginTop: 40, marginLeft: 16, marginRight: 16 },
  // No horizontal padding here anymore — row's own paddingHorizontal (below)
  // covers both the scroll-indicator clearance this used to provide via
  // paddingRight, and the left inset, while letting the row's own box
  // (background, border) still span full width.
  listContent: { paddingTop: 16, paddingBottom: 0 },
  // marginHorizontal cancels headerContent's paddingHorizontal just for this
  // box's own edges, so the border-bottom spans full screen width like the
  // row dividers below it — paddingHorizontal then re-insets the actual
  // content (the confirm/unconfirm buttons) back to the same position it
  // would've had without the negative margin.
  section: {
    marginHorizontal: -16,
    paddingHorizontal: 16,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
  },
  // paddingBottom matches `section`'s (8, not the old 16) exactly — that gap
  // was the actual source of the height mismatch (and the border sitting at
  // a different vertical offset), not the button height itself.
  selectAllRow: {
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
    marginHorizontal: -16,
    paddingHorizontal: 16,
  },
  // A real filled button now, spanning the full row (no alignSelf override,
  // so it stretches like confirmAllButton does in its own row) — same
  // paddingVertical/borderWidth/borderRadius as confirmAllButton so it
  // still computes to the identical auto-height, just with a real fill
  // instead of an invisible border standing in for one.
  selectAllButton: {
    backgroundColor: "#3366cc",
    borderWidth: 1,
    borderColor: "#3366cc",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  // No explicit fontSize — matches confirmAllButtonText/unconfirmAllButtonText
  // (both also unset), which is what makes selectAllButton's auto-height
  // actually equal confirmAllButton's rather than just approximately close.
  selectAllText: { color: "#fff", fontWeight: "600" },
  confirmBarRow: { flexDirection: "row", gap: 8 },
  confirmBarButton: { flex: 1 },
  // Wraps just the Confirm button (not Unconfirm) so the review-count badge
  // has a position: 'relative' anchor to sit absolute against.
  confirmBarBadgeWrapper: { flex: 1, position: "relative" },
  // Both buttons always render now (never a single full-width button, never
  // absent) — a button with nothing to act on is dimmed + disabled rather
  // than removed, so the row's shape never depends on confirmation counts.
  headerButtonDisabled: { opacity: 0.4 },
  // Same shape as QueueFooter's csvButton/sheetsButton (paddingVertical, not
  // an explicit height) so both button rows render at identical height —
  // still safe from the earlier border-width pixel shift because both
  // buttons here share the same borderWidth (see unconfirmAllButton below).
  confirmAllButton: {
    backgroundColor: "#1a7f37",
    borderWidth: 1,
    borderColor: "#1a7f37",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  confirmAllButtonText: { color: "#fff", fontWeight: "600" },
  // Small circular count badge, not inline text — the "N need review" count
  // used to be appended to the button label, which could wrap it to a 2nd
  // line. Overlaid on the Confirm button regardless of whether that button
  // itself is enabled, since it's informational, not an affordance.
  reviewBadge: {
    position: "absolute",
    top: -6,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: "#c66a00",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "#fff",
  },
  reviewBadgeText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  // Neutral/outlined, not red — unconfirming is a state toggle (the card
  // stays in the queue), not data loss, so it shouldn't read as destructive.
  unconfirmAllButton: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: "#999",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  unconfirmAllButtonText: { color: "#666", fontWeight: "600" },
  // Fixed height while shown — 2 lines of message text (numberOfLines={2}
  // below) at lineHeight 16 = 32px, comfortably inside the fixed 44px bar.
  // Tighter margin/padding than the confirm bar's `section` above it, so it
  // doesn't stack up excess space before the first row when it is showing.
  // Same marginHorizontal/paddingHorizontal trick as `section` above — the
  // border-bottom spans full screen width, content stays inset.
  needsReviewBar: {
    height: 36,
    marginHorizontal: -16,
    paddingHorizontal: 16,
    paddingBottom: 8,
    paddingTop:8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  // flex-start, not center — with a 2-line message, centering the icon
  // against the whole block would float it away from the first line; this
  // keeps it pinned next to the start of the text instead.
  needsReviewLeft: { flexDirection: "row", alignItems: "flex-start", flexShrink: 1, marginRight: 8 },
  needsReviewIcon: { fontSize: 13, color: "#c66a00", marginRight: 6, lineHeight: 16 },
  needsReviewText: { fontSize: 12, color: "#c66a00", lineHeight: 16, flexShrink: 1 },
  needsReviewLink: { fontSize: 13, color: "#3366cc", fontWeight: "600" },
  // Fixed height, not content-driven — the single biggest change here. Every
  // row (processing/ready/confirmed/failed, 1- or 2-line title, AI-assisted
  // or not) renders at exactly this height so scrolling feels uniform and
  // batch-confirm taps don't drift as neighboring rows resize.
  row: {
    flexDirection: "row",
    alignItems: "center",
    height: ROW_HEIGHT,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
  },
  // Subtle red wash on a selected row — an ambient second confirmation of
  // the destructive framing (this card is about to be discarded), on top
  // of the selection circle itself.
  rowSelected: { backgroundColor: "#fdecea" },
  // Fixed-width, same as statusSlot on the right — keeps the circle
  // aligned consistently row to row regardless of selection state.
  selectionSlot: { width: STATUS_SLOT_WIDTH, alignItems: "center", justifyContent: "center", marginRight: 8 },
  // Same geometry as pendingCircle/confirmedCircle elsewhere in this file
  // (size, borderRadius, borderWidth) — matches the visual weight of the
  // confirm-status circles, just recolored red for "will be discarded"
  // instead of green for "confirmed". Filled, not a bare checkmark, so it
  // reads as the same control language as the rest of the app.
  selectionCircle: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: "#ccc", backgroundColor: "transparent" },
  selectionCircleSelected: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#c00",
    backgroundColor: "#c00",
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCheck: { color: "#fff", fontSize: 12, fontWeight: "700" },
  thumbnailWrapper: { width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE, marginRight: 12, position: "relative" },
  thumbnail: { width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE, borderRadius: 6, backgroundColor: "#eee" },
  // Small notification-style badge overlapping the thumbnail's corner — this
  // is the ONLY place AI-assisted state shows; it never adds a text line.
  aiBadge: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#5b3bbf",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "#fff",
  },
  aiBadgeText: { fontSize: 10, lineHeight: 12 },
  // alignSelf: 'stretch' overrides row's alignItems: 'center' for just this
  // child, so textBlock fills the row's full fixed height instead of being
  // centered at its own (shorter) content height — that's what lets
  // justifyContent: 'space-between' push titleSlot to the top and
  // metadataSlot to the bottom of the row, anchored to opposite ends,
  // instead of the two sitting together as one centered block. paddingVertical
  // keeps both off the row's bare top/bottom edges — roughly the same
  // breathing room the old centered layout got for free from ROW_HEIGHT
  // being taller than the block's natural content height.
  textBlock: { flex: 1, alignSelf: "stretch", justifyContent: "space-between", paddingVertical: 12 },
  // Sized to actual content (1 or 2 lines, capped via numberOfLines={2}) —
  // NOT a fixed 2-line reservation. A fixed reservation kept a 1-line title
  // top-anchored with dead space below it before the metadata line, which
  // read as a layout bug. Row height still can't vary because `row` itself
  // has an explicit height — the uniform-row-height guarantee never
  // depended on titleSlot's own sizing.
  titleSlot: { justifyContent: "flex-start" },
  // Always exactly 1 line — a missing-field warning and the normal
  // Grade · Variant summary are mutually exclusive (see rowMetadata), so
  // this never needs more room than reserved here. No marginTop needed —
  // textBlock's space-between handles the gap to titleSlot now.
  metadataSlot: { height: METADATA_SLOT_HEIGHT, justifyContent: "flex-end" },
  rowTitle: { fontSize: 15, fontWeight: "600", lineHeight: TITLE_LINE_HEIGHT, textTransform: "uppercase" },
  rowSubtitle: { fontSize: 13, color: "#666", lineHeight: METADATA_LINE_HEIGHT, textTransform: "uppercase" },
  missingText: { fontSize: 13, color: "#c66a00", fontWeight: "600", lineHeight: METADATA_LINE_HEIGHT },
  // Fixed-width, always rendered (even empty) so the row's right edge never
  // shifts based on which status a card is in.
  statusSlot: { width: STATUS_SLOT_WIDTH, alignItems: "center", justifyContent: "center" },
  // Two states only — pending (outline, no fill) vs. confirmed (solid green
  // fill + checkmark). Quick Confirm reaches the same "confirmed" end state
  // as a full review, so it never gets a visually distinct icon. Both share
  // the exact same box geometry (size, borderRadius, borderWidth) — only
  // fill/border color differ — so toggling between them can't shift the
  // icon by a pixel from a border-width mismatch between the two states.
  pendingCircle: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: "#ccc", backgroundColor: "transparent" },
  confirmedCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#1a7f37",
    backgroundColor: "#1a7f37",
    alignItems: "center",
    justifyContent: "center",
  },
  confirmedCheck: { color: "#fff", fontSize: 12, fontWeight: "700" },
  retakeIcon: { fontSize: 20, color: "#c00" },
  deleteBar: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
  },
  deleteBarButton: { backgroundColor: "#c00", paddingVertical: 12, borderRadius: 8, alignItems: "center" },
  // At 0 selected — muted/inert, not the active destructive red. Still the
  // same button (position, height), so nothing shifts once the first card
  // gets selected.
  deleteBarButtonInert: { backgroundColor: "#e0e0e0" },
  deleteBarButtonText: { color: "#fff", fontWeight: "600" },
  deleteBarButtonTextInert: { color: "#888" },
});
