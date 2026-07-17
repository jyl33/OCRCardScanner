import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";

import { runSpikeHarness, SpikeReport } from "./runHarness";

export function SpikeHarness() {
  const [report, setReport] = useState<SpikeReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    runSpikeHarness()
      .then(setReport)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={styles.error}>Spike failed: {error}</Text>
      </View>
    );
  }

  if (!report) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" />
        <Text>Running OCR over sample slabs…</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>PSA Label OCR Spike</Text>
      <Text>OCR supported on this device: {String(report.isSupported)}</Text>
      <Text>
        Images processed: {report.totalImages} ({report.imagesWithTruth} with truth data)
      </Text>

      <Text style={styles.subheading}>Field accuracy (raw OCR text contains expected value)</Text>
      {Object.keys(report.fieldAccuracy).length === 0 && (
        <Text style={styles.warn}>No scored fields yet — add samples to spike/samples/ and truth.json.</Text>
      )}
      {Object.entries(report.fieldAccuracy).map(([field, acc]) => (
        <Text key={field}>
          {field}: {acc.pass}/{acc.total} ({(acc.rate * 100).toFixed(0)}%)
        </Text>
      ))}

      <Text style={styles.subheading}>Naive regex parse accuracy</Text>
      <Text>certNumber: {(report.naiveParseAccuracy.certNumber * 100).toFixed(0)}%</Text>
      <Text>year: {(report.naiveParseAccuracy.year * 100).toFixed(0)}%</Text>
      <Text>grade: {(report.naiveParseAccuracy.grade * 100).toFixed(0)}%</Text>

      <Text style={styles.subheading}>Per-image detail</Text>
      {report.images.map((img) => (
        <View key={img.id} style={styles.imageBlock}>
          <Text style={styles.imageId}>
            {img.id} {img.era ? `(${img.era})` : ""}
          </Text>
          {img.missingTruth && <Text style={styles.warn}>No truth entry — add one to spike/truth.json</Text>}
          {img.error && <Text style={styles.error}>Error: {img.error}</Text>}
          {img.fieldResults.map((fr) => (
            <Text key={fr.field}>
              {fr.ocrTextMatch ? "PASS" : "FAIL"} {fr.field}: expected "{fr.expected}"
            </Text>
          ))}
          <Text style={styles.rawText}>raw: {img.rawLines.join(" | ")}</Text>
        </View>
      ))}

      <Text style={styles.footer}>Full report written to app Documents/spike-report.json</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, marginTop: 40 },
  centered: { alignItems: "center", justifyContent: "center" },
  content: { paddingBottom: 40 },
  heading: { fontSize: 20, fontWeight: "700", marginBottom: 8 },
  subheading: { fontSize: 16, fontWeight: "600", marginTop: 16, marginBottom: 4 },
  imageBlock: { marginTop: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" },
  imageId: { fontWeight: "600" },
  warn: { color: "#b8860b" },
  error: { color: "#c00" },
  rawText: { color: "#666", fontSize: 12, marginTop: 4 },
  footer: { marginTop: 24, fontSize: 12, color: "#888" },
});
