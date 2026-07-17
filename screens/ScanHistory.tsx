import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback, useLayoutEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TouchableOpacity, View } from "react-native";

import { CardRecord } from "../engine";
import { sqliteCertCache } from "../storage/certCache";

interface ScanHistoryProps {
  onEdit: (record: CardRecord) => void;
}

// History of cards that have been scanned AND exported (via the queue screen
// — see screens/CaptureQueueList.tsx). Export lives there, not here — but
// mistakes in already-committed data still need a way to be fixed, hence
// edit/delete right on this screen. Editing pushes a real stack screen (see
// navigation/AppNavigator.tsx's "EditHistoryCard") rather than swapping in
// place, so it gets swipe-back like Review does — reload on focus picks up
// whatever was saved (or deleted) there.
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
    setIsSelecting(false);
    setSelectedIds(new Set());
  }

  // The Edit/Cancel toggle lives in the native header (left side — the gear
  // icon from AppNavigator already owns the right side), so it has to be
  // injected via setOptions rather than rendered inline like the rest of
  // this screen.
  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: () => (
        <TouchableOpacity onPress={() => (isSelecting ? stopSelecting() : setIsSelecting(true))} hitSlop={8}>
          <Text style={styles.headerButtonText}>{isSelecting ? "Cancel" : "Edit"}</Text>
        </TouchableOpacity>
      ),
    });
  }, [navigation, isSelecting]);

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
                <TouchableOpacity onPress={toggleSelectAll}>
                  <Text style={styles.selectAllText}>{allSelected ? "Deselect All" : "Select All"}</Text>
                </TouchableOpacity>
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            const selected = selectedIds.has(item.certNumber);
            return (
              <TouchableOpacity style={styles.row} onPress={() => handleRowPress(item)}>
                {isSelecting && <Text style={[styles.selectionIndicator, selected && styles.selectionIndicatorSelected]}>{selected ? "✓" : "○"}</Text>}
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

      {isSelecting && selectedIds.size > 0 && (
        <View style={styles.deleteBar}>
          <TouchableOpacity style={styles.deleteBarButton} onPress={handleDeleteSelected}>
            <Text style={styles.deleteBarButtonText}>
              Delete {selectedIds.size} Card{selectedIds.size > 1 ? "s" : ""}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingLeft: 16 },
  headerButtonText: { color: "#3366cc", fontSize: 16, paddingLeft: 12 },
  loading: { marginTop: 40 },
  empty: { textAlign: "center", color: "#888", marginTop: 40, marginRight: 16 },
  // Right padding on content (not just the row) so the row's own touch
  // targets sit clear of where iOS draws the scroll indicator.
  listContent: { paddingBottom: 40, paddingRight: 16 },
  selectAllRow: { marginBottom: 8, marginTop: 12 },
  selectAllText: { color: "#3366cc", fontSize: 15, fontWeight: "600" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
  },
  selectionIndicator: { fontSize: 20, color: "#ccc", width: 28 },
  selectionIndicatorSelected: { color: "#1a7f37" },
  rowBody: { flex: 1 },
  // Rows vary in height by design — see the matching comment in
  // CaptureQueueList.tsx for why a fixed-height reservation was wrong here.
  rowTitle: { fontSize: 16, fontWeight: "600", lineHeight: 21, textTransform: "uppercase" },
  rowSubtitle: { fontSize: 13, color: "#666", marginTop: 4, textTransform: "uppercase" },
  deleteBar: { paddingVertical: 12, paddingRight: 16, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" },
  deleteBarButton: { backgroundColor: "#c00", paddingVertical: 12, borderRadius: 8, alignItems: "center" },
  deleteBarButtonText: { color: "#fff", fontWeight: "600" },
});
