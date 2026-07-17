import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";

import { EngineHarnessReport, runEngineHarness } from "./runEngineHarness";

// Bulk accuracy test for the real pipeline (native OCR + engine/normalize.ts)
// against a larger, known-answer photo set — the production-code successor
// to the Phase 0 spike (SpikeHarness.tsx), which tested raw OCR text and a
// throwaway parser before the real engine existed. See spike/README.md for
// how to add more samples and how to run this.
export function EngineHarness() {
  const [report, setReport] = useState<EngineHarnessReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    runEngineHarness()
      .then(setReport)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={styles.error}>Harness failed: {error}</Text>
      </View>
    );
  }

  if (!report) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" />
        <Text>Running the real pipeline over sample slabs…</Text>
      </View>
    );
  }

  const failing = report.images.filter((img) => img.fieldResults.some((fr) => !fr.pass) || img.error);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Engine Accuracy Harness</Text>
      <Text>OCR supported on this device: {String(report.isSupported)}</Text>
      <Text>
        Images processed: {report.totalImages} ({report.imagesWithTruth} with truth data)
      </Text>

      <Text style={styles.subheading}>Confidence</Text>
      <Text>average: {(report.confidenceStats.average * 100).toFixed(0)}%</Text>
      <Text>
        min: {(report.confidenceStats.min * 100).toFixed(0)}% · max: {(report.confidenceStats.max * 100).toFixed(0)}%
      </Text>
      <Text>
        below 50%: {report.confidenceStats.below50} · below 80%: {report.confidenceStats.below80}
      </Text>

      <Text style={styles.subheading}>Field accuracy (overall)</Text>
      {Object.keys(report.fieldAccuracy).length === 0 && (
        <Text style={styles.warn}>No scored fields yet — add samples to spike/samples/ and truth.json.</Text>
      )}
      {Object.entries(report.fieldAccuracy).map(([field, acc]) => (
        <Text key={field}>
          {field}: {acc.pass}/{acc.total} ({(acc.rate * 100).toFixed(0)}%)
        </Text>
      ))}

      <Text style={styles.subheading}>Field accuracy by era</Text>
      {Object.entries(report.fieldAccuracyByEra).map(([era, fields]) => (
        <View key={era} style={styles.eraBlock}>
          <Text style={styles.eraName}>{era}</Text>
          {Object.entries(fields).map(([field, acc]) => (
            <Text key={field}>
              {field}: {acc.pass}/{acc.total} ({(acc.rate * 100).toFixed(0)}%)
            </Text>
          ))}
        </View>
      ))}

      <Text style={styles.subheading}>
        Failing / errored images ({failing.length}/{report.imagesWithTruth})
      </Text>
      {failing.map((img) => (
        <View key={img.id} style={styles.imageBlock}>
          <Text style={styles.imageId}>
            {img.id} {img.era ? `(${img.era})` : ""} {img.confidence !== undefined ? `· ${(img.confidence * 100).toFixed(0)}%` : ""}
          </Text>
          {img.missingTruth && <Text style={styles.warn}>No truth entry — add one to spike/truth.json</Text>}
          {img.error && <Text style={styles.error}>Error: {img.error}</Text>}
          {img.fieldResults
            .filter((fr) => !fr.pass)
            .map((fr) => (
              <Text key={fr.field} style={styles.error}>
                {fr.field}: expected "{fr.expected}", got "{fr.actual}"
              </Text>
            ))}
        </View>
      ))}

      <Text style={styles.footer}>Full report written to app Documents/engine-harness-report.json</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, marginTop: 40 },
  centered: { alignItems: "center", justifyContent: "center" },
  content: { paddingBottom: 40 },
  heading: { fontSize: 20, fontWeight: "700", marginBottom: 8 },
  subheading: { fontSize: 16, fontWeight: "600", marginTop: 16, marginBottom: 4 },
  eraBlock: { marginTop: 8 },
  eraName: { fontWeight: "600", color: "#444" },
  imageBlock: { marginTop: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" },
  imageId: { fontWeight: "600" },
  warn: { color: "#b8860b" },
  error: { color: "#c00" },
  footer: { marginTop: 24, fontSize: 12, color: "#888" },
});
