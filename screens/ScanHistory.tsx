import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback, useLayoutEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, LayoutAnimation, StyleSheet, Text, TouchableOpacity, View } from "react-native";

import { CardRecord } from "../engine";
import { sqliteCertCache } from "../storage/certCache";

interface ScanHistoryProps {
  onEdit: (record: CardRecord) => void;
}

const SELECTION_SLOT_WIDTH = 28;

// Same rationale as CaptureQueueList.tsx's identical constant — update-only
// (no create/delete fade) keeps the header Edit/Cancel button from greying
// out when it's torn down and rebuilt via navigation.setOptions.
const EDIT_MODE_TRANSITION = {
  duration: 180,
  update: { type: LayoutAnimation.Types.easeInEaseOut },
};

// History of cards that have been scanned AND exported (via the queue screen
// — see screens/CaptureQueueList.tsx). Export lives there, not here — but
// mistakes in already-committed data still need a way to be fixed, hence
// edit/delete right on this screen. Editing pushes a real stack screen (see
// navigation/AppNavigator.tsx's "EditHistoryCard") rather than swapping in
// place, so it gets swipe-back like Review does — reload on focus picks up
// whatever was saved (or deleted) there.
//
// Edit/select/delete below mirrors CaptureQueueList.tsx's edit/select/
// discard workflow (real full-width Select All button, selection circles,
// row background wash, always-rendered action bar) — kept as "Delete", not
// "Discard", since this removes a permanently committed cert-cache record
// rather than an item that was never confirmed/exported yet.
export function ScanHistory({ onEdit }: ScanHistoryProps) {
  const navigation = useNavigation();
  const [records, setRecords] = useState<CardRecord[] | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const load = useCallback(() => {
    sqliteCertCache.getAllCerts().then(setRecords);
  }, []);

  useFocusEffect(load);

  function stopSelecting() {
    LayoutAnimation.configureNext(EDIT_MODE_TRANSITION);
    setIsSelecting(false);
    setSelectedIds(new Set());
  }

  function startSelecting() {
    LayoutAnimation.configureNext(EDIT_MODE_TRANSITION);
    setIsSelecting(true);
  }

  // The Edit/Cancel toggle lives in the native header (left side — the gear
  // icon from AppNavigator already owns the right side), so it has to be
  // injected via setOptions rather than rendered inline like the rest of
  // this screen.
  useLayoutEffect(() => {
    // Nothing to select with an empty history — Cancel (while already
    // selecting) always stays enabled regardless, matching the same rule in
    // CaptureQueueList.tsx.
    const canEnterEdit = isSelecting || !!records?.length;
    navigation.setOptions({
      headerLeft: () => (
        // activeOpacity=1 — see CaptureQueueList.tsx's identical header
        // button for why: this button is torn down and rebuilt via
        // setOptions on every tap, which TouchableOpacity's own press-dim
        // animation doesn't always survive cleanly.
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
  }, [navigation, isSelecting, records]);

  function toggleSelected(certNumber: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(certNumber)) {
        next.delete(certNumber);
      } else {
        next.add(certNumber);
      }
      return next;
    });
  }

  function handleRowPress(item: CardRecord) {
    if (isSelecting) {
      toggleSelected(item.certNumber);
    } else {
      onEdit(item);
    }
  }

  const allSelected = !!records && records.length > 0 && records.every((r) => selectedIds.has(r.certNumber));

  function toggleSelectAll() {
    setSelectedIds(allSelected ? new Set() : new Set((records ?? []).map((r) => r.certNumber)));
  }

  function handleDeleteSelected() {
    const count = selectedIds.size;
    Alert.alert("Delete Cards", `Remove ${count} card${count > 1 ? "s" : ""} from your history?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          for (const certNumber of selectedIds) {
            await sqliteCertCache.deleteCert(certNumber);
          }
          stopSelecting();
          load();
        },
      },
    ]);
  }

  return (
    <View style={styles.container}>
      {records === null ? (
        <ActivityIndicator style={styles.loading} />
      ) : records.length === 0 ? (
        <Text style={styles.empty}>No cards exported yet.</Text>
      ) : (
        <FlatList
          data={records}
          keyExtractor={(item) => item.certNumber}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            isSelecting ? (
              <View style={styles.selectAllRow}>
                <TouchableOpacity style={styles.selectAllButton} onPress={toggleSelectAll}>
                  <Text style={styles.selectAllText}>{allSelected ? "Deselect All" : "Select All"}</Text>
                </TouchableOpacity>
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            const selected = selectedIds.has(item.certNumber);
            return (
              <TouchableOpacity
                style={[styles.row, isSelecting && selected && styles.rowSelected]}
                onPress={() => handleRowPress(item)}
              >
                {isSelecting && (
                  <View style={styles.selectionSlot}>
                    {selected ? (
                      <View style={styles.selectionCircleSelected}>
                        <Text style={styles.selectionCheck}>✓</Text>
                      </View>
                    ) : (
                      <View style={styles.selectionCircle} />
                    )}
                  </View>
                )}
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {item.year} {item.brand} {item.subject}
                  </Text>
                  <Text style={styles.rowSubtitle}>
                    {item.grade ? `PSA ${item.grade}` : "Grade unknown"} · Cert {item.certNumber}
                    {item.variety ? ` · ${item.variety}` : ""}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* Always rendered while selecting, regardless of selection count —
          matches CaptureQueueList.tsx's deleteBar so the list doesn't jump
          when the first card gets selected or the last one gets deselected.
          Only color/label/enabled-state change between 0 and 1+ selected. */}
      {isSelecting && (
        <View style={styles.deleteBar}>
          <TouchableOpacity
            style={[styles.deleteBarButton, selectedIds.size === 0 && styles.deleteBarButtonInert]}
            onPress={handleDeleteSelected}
            disabled={selectedIds.size === 0}
          >
            <Text style={[styles.deleteBarButtonText, selectedIds.size === 0 && styles.deleteBarButtonTextInert]}>
              Delete {selectedIds.size} card{selectedIds.size === 1 ? "" : "s"}.
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // No horizontal padding here (or on listContent) — moved onto `row` and
  // `selectAllRow` instead, matching CaptureQueueList.tsx, so each row spans
  // full width edge-to-edge and a selected row's background wash covers the
  // whole row rather than stopping at a list-level gutter.
  container: { flex: 1 },
  headerButtonText: { color: "#3366cc", fontSize: 16, paddingLeft: 12 },
  headerButtonTextDisabled: { color: "#b3b3b3" },
  loading: { marginTop: 40 },
  empty: { textAlign: "center", color: "#888", marginTop: 40, marginHorizontal: 16 },
  listContent: { paddingTop: 0, paddingBottom: 40 },
  selectAllRow: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    paddingTop: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
  },
  // A real filled button, not a text link — matches CaptureQueueList.tsx's
  // selectAllButton.
  selectAllButton: {
    backgroundColor: "#3366cc",
    borderWidth: 1,
    borderColor: "#3366cc",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  selectAllText: { color: "#fff", fontWeight: "600" },
  // paddingHorizontal here (not on listContent) covers both the scroll-
  // indicator clearance the old listContent.paddingRight used to provide
  // and the left inset, while letting the row's own box (background, border)
  // span full width — same reasoning as CaptureQueueList.tsx's `row`.
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
  },
  // Same red wash as CaptureQueueList.tsx's rowSelected — an ambient second
  // confirmation of the destructive framing, on top of the selection circle.
  rowSelected: { backgroundColor: "#fdecea" },
  selectionSlot: { width: SELECTION_SLOT_WIDTH, alignItems: "center", justifyContent: "center", marginRight: 8 },
  // Same geometry as CaptureQueueList.tsx's selectionCircle/
  // selectionCircleSelected — matches the visual weight and destructive-red
  // color language used there for the same "will be removed" action.
  selectionCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#ccc",
    backgroundColor: "transparent",
  },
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
  rowBody: { flex: 1 },
  // Rows vary in height by design — see the matching comment in
  // CaptureQueueList.tsx for why a fixed-height reservation was wrong there;
  // History has no thumbnail/status-icon anatomy forcing uniform rows.
  rowTitle: { fontSize: 16, fontWeight: "600", lineHeight: 21, textTransform: "uppercase" },
  rowSubtitle: { fontSize: 13, color: "#666", marginTop: 4, textTransform: "uppercase" },
  deleteBar: { paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" },
  deleteBarButton: { backgroundColor: "#c00", paddingVertical: 12, borderRadius: 8, alignItems: "center" },
  // At 0 selected — muted/inert, not the active destructive red. Same button
  // position/height either way, so nothing shifts once the first card gets
  // selected.
  deleteBarButtonInert: { backgroundColor: "#e0e0e0" },
  deleteBarButtonText: { color: "#fff", fontWeight: "600" },
  deleteBarButtonTextInert: { color: "#888" },
});
