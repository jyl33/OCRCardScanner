import { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";

import { csvClipboardAdapter } from "../adapters/csv";
import { isGoogleConnected } from "../adapters/googleAuth";
import { exportRecordsToSheet, getSheetConfig } from "../adapters/sheets";
import { QueueItem } from "../storage/captureQueue";

interface QueueFooterProps {
  confirmedItems: QueueItem[];
  /** All items currently in the queue (any status) — the denominator for the progress label. */
  totalCount: number;
  /** Called after a successful export (CSV or Sheets) with the exported items — commits them to history and clears the queue. */
  onExported: (items: QueueItem[]) => Promise<void>;
}

/**
 * Always mounted by CaptureQueueList regardless of confirmation count — never
 * conditionally rendered on confirmedItems.length. That used to be
 * GoogleSheetsPanel's job, gated behind `{confirmedItems.length > 0 && ...}`
 * in the FlatList header, which unmounted (losing any typed tab name) and
 * reflowed the whole list every time a card was confirmed or unconfirmed.
 * Internal state here (tab name, progress count) just updates in place.
 */
export function QueueFooter({ confirmedItems, totalCount, onExported }: QueueFooterProps) {
  const [sheetsConfigured, setSheetsConfigured] = useState<boolean | null>(null);
  const [tabName, setTabName] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    checkConfigured().then(({ ok }) => setSheetsConfigured(ok));
  }, []);

  async function checkConfigured(): Promise<{ ok: boolean }> {
    const [connected, config] = await Promise.all([isGoogleConnected(), getSheetConfig()]);
    return { ok: connected && !!config.spreadsheetId };
  }

  async function handleCopyCsv() {
    const records = confirmedItems.map((item) => item.record!);
    const result = await csvClipboardAdapter.export(records);
    if (result.success) {
      await onExported(confirmedItems);
    }
    Alert.alert(result.success ? "Copied" : "Export failed", result.message);
  }

  async function handleExportSheets() {
    const { ok } = await checkConfigured();
    setSheetsConfigured(ok);
    if (!ok) {
      Alert.alert("Google Sheets not set up", "Connect Google Sheets and choose a target spreadsheet in Settings first.");
      return;
    }
    if (!tabName.trim()) {
      Alert.alert("Name the tab", 'Give this batch a tab name first, e.g. "Blez 7/14".');
      return;
    }

    setExporting(true);
    try {
      const result = await exportRecordsToSheet(confirmedItems, tabName.trim());
      if (result.success) {
        await onExported(confirmedItems);
        setTabName("");
      }
      Alert.alert(result.success ? "Exported" : "Export failed", result.message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.progress}>
        {confirmedItems.length} of {totalCount} confirmed
      </Text>
      <TextInput
        style={styles.input}
        placeholder='Tab name, e.g. "Blez 7/14"'
        value={tabName}
        onChangeText={setTabName}
        autoCapitalize="none"
      />
      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.csvButton} onPress={handleCopyCsv}>
          <Text style={styles.csvButtonText}>Copy as CSV</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.sheetsButton} onPress={handleExportSheets} disabled={exporting}>
          <Text style={styles.sheetsButtonText}>{exporting ? "Exporting…" : "Export to Sheets"}</Text>
        </TouchableOpacity>
      </View>
      {sheetsConfigured === false && <Text style={styles.hint}>Set up Google Sheets in Settings to enable export.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#ccc",
    backgroundColor: "#fff",
  },
  progress: { fontSize: 12, color: "#888", textAlign: "center", marginBottom: 8 },
  input: { borderWidth: 1, borderColor: "#ccc", borderRadius: 6, padding: 10, fontSize: 14, marginBottom: 8 },
  actionRow: { flexDirection: "row", gap: 8 },
  // Outlined/secondary — deliberately not visually gated by the tab-name
  // field above it, since a clipboard copy doesn't depend on it at all.
  csvButton: {
    flex: 1,
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: "#999",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  csvButtonText: { color: "#555", fontWeight: "600" },
  // Matching borderWidth (color = own background, so it's invisible) keeps
  // this the same total height as csvButton — neither button has an
  // explicit height, so without a matching border here, csvButton's real
  // border would make it taller than this one by 2 * borderWidth.
  sheetsButton: {
    flex: 1,
    backgroundColor: "#1a1a1a",
    borderWidth: 1,
    borderColor: "#1a1a1a",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  sheetsButtonText: { color: "#fff", fontWeight: "600" },
  hint: { color: "#888", fontSize: 12, textAlign: "center", marginTop: 8 },
});
