import { useHeaderHeight } from "@react-navigation/elements";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

import { aiFieldKeys, fixCardWithAi } from "../adapters/aiFix";
import { CardRecord } from "../engine";
import { getMissingFields } from "./missingFields";
import { sharedStyles as styles } from "./sharedStyles";

function confidenceColor(confidence: number): string {
  if (confidence >= 0.8) return "#1a7f37";
  if (confidence >= 0.5) return "#9a6700";
  return "#c00";
}

export interface ReviewFormProps {
  /** Omitted when editing an already-saved card — photos are never persisted to the cert cache. */
  imageUri?: string;
  record: CardRecord;
  /** Omitted along with imageUri — no photo means no retake. */
  onRetake?: () => void;
  onConfirm: (record: CardRecord) => void;
  onCancel: () => void;
  confirmLabel?: string;
  /**
   * Move to the next/previous card in a batch without leaving this screen —
   * only wired when reviewing from the Queue. Render prop's caller is
   * expected to pass a new `record` (and swap the component's `key`, so
   * field edits don't bleed from one card to the next).
   */
  onNext?: () => void;
  onPrevious?: () => void;
  hasNext?: boolean;
  hasPrevious?: boolean;
  /** Field keys the last successful Fix with AI call populated — drives the "AI-assisted" indicator on mount. */
  aiFixedFields?: string[];
  /**
   * Fires when fields change outside the normal Confirm flow (currently:
   * after a successful Fix with AI) so the in-progress edit survives leaving
   * this screen without confirming — only wired for the Queue review flow,
   * same scoping as imageUri/onNext.
   */
  onFieldsChanged?: (record: CardRecord, aiFixedFields: string[]) => void;
}

export function ReviewForm({
  imageUri,
  record,
  onRetake,
  onConfirm,
  onCancel,
  confirmLabel = "Confirm",
  onNext,
  onPrevious,
  hasNext,
  hasPrevious,
  aiFixedFields,
  onFieldsChanged,
}: ReviewFormProps) {
  const headerHeight = useHeaderHeight();
  const [showRawText, setShowRawText] = useState(false);
  const [isFixingWithAi, setIsFixingWithAi] = useState(false);
  const [fields, setFields] = useState({
    certNumber: record.certNumber,
    grade: record.grade,
    gradeLabel: record.gradeLabel ?? "",
    year: record.year,
    brand: record.brand,
    subject: record.subject,
    cardNumber: record.cardNumber ?? "",
    variety: record.variety ?? "",
  });
  // Which fields currently hold an AI-suggested (not yet human-retyped)
  // value — seeded from the persisted set, cleared per-field the moment the
  // dealer edits it themselves so the badge never lies about provenance.
  const [aiFilledKeys, setAiFilledKeys] = useState<Set<string>>(new Set(aiFixedFields ?? []));

  function setField(key: keyof typeof fields, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }));
    setAiFilledKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }

  function buildRecord(f: typeof fields): CardRecord {
    return {
      ...record,
      certNumber: f.certNumber.trim(),
      grade: f.grade.trim(),
      gradeLabel: f.gradeLabel.trim() || undefined,
      year: f.year.trim(),
      brand: f.brand.trim(),
      subject: f.subject.trim(),
      cardNumber: f.cardNumber.trim() || undefined,
      variety: f.variety.trim() || undefined,
    };
  }

  async function handleFixWithAi() {
    if (!imageUri) return;
    setIsFixingWithAi(true);
    try {
      const aiFields = await fixCardWithAi(imageUri);
      // Only fill in what the AI actually returned — a field it left blank
      // (genuinely unreadable) shouldn't overwrite something the dealer
      // already typed correctly.
      const merged = {
        ...fields,
        ...(aiFields.certNumber && { certNumber: aiFields.certNumber }),
        ...(aiFields.grade && { grade: aiFields.grade }),
        ...(aiFields.gradeLabel && { gradeLabel: aiFields.gradeLabel }),
        ...(aiFields.year && { year: aiFields.year }),
        ...(aiFields.brand && { brand: aiFields.brand }),
        ...(aiFields.subject && { subject: aiFields.subject }),
        ...(aiFields.cardNumber && { cardNumber: aiFields.cardNumber }),
        ...(aiFields.variety && { variety: aiFields.variety }),
      };
      setFields(merged);
      // Replaces, not merges with, any previously-tracked AI keys — reflects
      // this latest read rather than accumulating across repeated taps.
      const filledKeys = new Set(aiFieldKeys(aiFields));
      setAiFilledKeys(filledKeys);
      // Persisted immediately (not just local state) so it survives leaving
      // this screen without hitting Confirm — the human-confirm gate itself
      // is untouched, this only saves the draft.
      onFieldsChanged?.(buildRecord(merged), Array.from(filledKeys));
    } catch (err) {
      Alert.alert("Fix with AI failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setIsFixingWithAi(false);
    }
  }

  // Live, not just the original OCR read — clears the moment the dealer
  // types a value in, rather than staying red until Confirm.
  const missingFields = new Set(
    getMissingFields({
      ...record,
      certNumber: fields.certNumber.trim(),
      grade: fields.grade.trim(),
      gradeLabel: fields.gradeLabel.trim() || undefined,
      year: fields.year.trim(),
      brand: fields.brand.trim(),
      subject: fields.subject.trim(),
    })
  );

  function handleConfirm() {
    onConfirm(buildRecord(fields));
  }

  const showPager = onNext !== undefined || onPrevious !== undefined;

  return (
    <KeyboardAvoidingView
      style={pagerStyles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {imageUri && <Image source={{ uri: imageUri }} style={styles.preview} resizeMode="contain" />}

        {showPager && (
          <View style={pagerStyles.pager}>
            <TouchableOpacity onPress={onPrevious} disabled={!hasPrevious}>
              <Text style={[pagerStyles.pagerText, !hasPrevious && pagerStyles.pagerTextDisabled]}>‹ Previous</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onNext} disabled={!hasNext}>
              <Text style={[pagerStyles.pagerText, !hasNext && pagerStyles.pagerTextDisabled]}>Next ›</Text>
            </TouchableOpacity>
          </View>
        )}

        {record.meta.readMethod === "cache" ? (
          <Text style={styles.cacheHit}>Already scanned — showing saved data</Text>
        ) : (
          <Text style={[styles.confidence, { color: confidenceColor(record.meta.confidence) }]}>
            Confidence: {(record.meta.confidence * 100).toFixed(0)}%
          </Text>
        )}

        <Field
          label="Cert Number"
          value={fields.certNumber}
          onChangeText={(v) => setField("certNumber", v)}
          flagged={missingFields.has("Cert Number")}
          aiFilled={aiFilledKeys.has("certNumber")}
        />
        <Field
          label="Grade"
          value={fields.grade}
          onChangeText={(v) => setField("grade", v)}
          flagged={missingFields.has("Grade")}
          aiFilled={aiFilledKeys.has("grade")}
        />
        <Field
          label="Grade Label"
          value={fields.gradeLabel}
          onChangeText={(v) => setField("gradeLabel", v)}
          flagged={missingFields.has("Grade Label")}
          aiFilled={aiFilledKeys.has("gradeLabel")}
        />
        <Field
          label="Year"
          value={fields.year}
          onChangeText={(v) => setField("year", v)}
          flagged={missingFields.has("Year")}
          aiFilled={aiFilledKeys.has("year")}
        />
        <Field
          label="Brand"
          value={fields.brand}
          onChangeText={(v) => setField("brand", v)}
          flagged={missingFields.has("Brand")}
          aiFilled={aiFilledKeys.has("brand")}
        />
        <Field
          label="Subject"
          value={fields.subject}
          onChangeText={(v) => setField("subject", v)}
          flagged={missingFields.has("Subject")}
          aiFilled={aiFilledKeys.has("subject")}
        />
        <Field
          label="Card Number"
          value={fields.cardNumber}
          onChangeText={(v) => setField("cardNumber", v)}
          aiFilled={aiFilledKeys.has("cardNumber")}
        />
        <Field
          label="Variety"
          value={fields.variety}
          onChangeText={(v) => setField("variety", v)}
          aiFilled={aiFilledKeys.has("variety")}
        />

        {imageUri && (
          <TouchableOpacity
            style={[styles.button, styles.buttonSecondary]}
            onPress={handleFixWithAi}
            disabled={isFixingWithAi}
          >
            {isFixingWithAi ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Fix with AI</Text>}
          </TouchableOpacity>
        )}

        <TouchableOpacity onPress={() => setShowRawText((v) => !v)}>
          <Text style={styles.rawTextToggle}>{showRawText ? "Hide" : "Show"} raw OCR text</Text>
        </TouchableOpacity>
        {showRawText && <Text style={styles.mono}>{record.meta.rawText ?? "(none)"}</Text>}

        <TouchableOpacity style={styles.button} onPress={handleConfirm}>
          <Text style={styles.buttonText}>{confirmLabel}</Text>
        </TouchableOpacity>
        {onRetake && (
          <TouchableOpacity style={[styles.button, styles.buttonSecondary]} onPress={onRetake}>
            <Text style={styles.buttonText}>Retake Photo</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={onCancel}>
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

interface FieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  flagged?: boolean;
  /** Value currently came from Fix with AI, not OCR or a manual edit — cleared the moment the dealer retypes it (see setField). */
  aiFilled?: boolean;
}

function Field({ label, value, onChangeText, flagged, aiFilled }: FieldProps) {
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, flagged && styles.fieldLabelFlagged, aiFilled && styles.fieldLabelAiFilled]}>
        {label}
        {aiFilled ? " · ✨AI" : ""}
      </Text>
      <TextInput
        style={[styles.input, fieldStyles.uppercaseInput, flagged && styles.inputFlagged, aiFilled && styles.inputAiFilled]}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="characters"
      />
    </View>
  );
}

const pagerStyles = StyleSheet.create({
  flex: { flex: 1 },
  pager: { flexDirection: "row", justifyContent: "space-between", marginBottom: 16 },
  pagerText: { color: "#3366cc", fontSize: 15, fontWeight: "600" },
  pagerTextDisabled: { color: "#ccc" },
});

// Display-only — doesn't touch the underlying field value, just how it
// renders here. sharedStyles.input is also used by SettingsScreen
// (spreadsheet ID), which shouldn't be forced uppercase, so this stays
// local to ReviewForm's Field.
const fieldStyles = StyleSheet.create({
  uppercaseInput: { textTransform: "uppercase" },
});
