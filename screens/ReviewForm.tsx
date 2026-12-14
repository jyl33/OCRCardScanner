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
import { CardRecord, normalizeAsGrader, scoreFieldCompleteness } from "../engine";
import { getMissingFields } from "./missingFields";
import { sharedStyles as styles } from "./sharedStyles";

// Named to match the label it drives ("Fields detected: X%") — this is a
// completeness metric, not a trust/accuracy signal, so the color scale and
// the function name both avoid "confidence" language.
function completenessColor(completeness: number): string {
  if (completeness >= 0.8) return "#1a7f37";
  if (completeness >= 0.5) return "#9a6700";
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
  // Grading company and BGS autograph grade — kept out of `fields` so the "Fix
  // with AI" full-replace (which only covers the OCR text fields) never clears
  // them. The grader drives which normalizer re-runs on override below.
  const [grader, setGrader] = useState<CardRecord["grader"]>(record.grader);
  const [autographGrade, setAutographGrade] = useState(record.autographGrade ?? "");
  // Which fields currently hold an AI-suggested (not yet human-retyped)
  // value — seeded from the persisted set, cleared per-field the moment the
  // dealer edits it themselves so the badge never lies about provenance.
  const [aiFilledKeys, setAiFilledKeys] = useState<Set<string>>(new Set(aiFixedFields ?? []));
  // Distinct from aiFilledKeys — a one-way flag for the top-of-form badge.
  // Manually editing every AI-set field clears aiFilledKeys down to empty,
  // but "Reviewed by AI" should still describe what happened to this card
  // overall, so this never resets back to false once true.
  const [everReviewedByAi, setEverReviewedByAi] = useState((aiFixedFields?.length ?? 0) > 0);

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
      grader,
      certNumber: f.certNumber.trim(),
      grade: f.grade.trim(),
      gradeLabel: f.gradeLabel.trim() || undefined,
      year: f.year.trim(),
      brand: f.brand.trim(),
      subject: f.subject.trim(),
      cardNumber: f.cardNumber.trim() || undefined,
      variety: f.variety.trim() || undefined,
      autographGrade: autographGrade.trim() || undefined,
    };
  }

  // Grader override: re-run the chosen grader's normalizer on the stored raw OCR
  // and repopulate every field from it — the same instant re-read as Fix with
  // AI, but deterministic and offline. A full replace (not a merge): switching
  // grader means the whole label was read under the wrong company, so stale
  // fields from the other parser shouldn't linger. No rawText (e.g. a manually
  // entered or legacy record) means nothing to re-parse — just switch the tag.
  function handleGraderChange(next: CardRecord["grader"]) {
    if (next === grader) return;
    setGrader(next);
    const rawText = record.meta.rawText;
    if (!rawText) return;
    const { fields: reparsed } = normalizeAsGrader(rawText, next);
    setFields({
      certNumber: reparsed.certNumber,
      grade: reparsed.grade,
      gradeLabel: reparsed.gradeLabel ?? "",
      year: reparsed.year,
      brand: reparsed.brand,
      subject: reparsed.subject,
      cardNumber: reparsed.cardNumber ?? "",
      variety: reparsed.variety ?? "",
    });
    setAutographGrade(reparsed.autographGrade ?? "");
    // These values came fresh from OCR, not AI, so drop the AI-filled markers.
    setAiFilledKeys(new Set());
  }

  async function handleFixWithAi() {
    if (!imageUri) return;
    setIsFixingWithAi(true);
    try {
      const aiFields = await fixCardWithAi(imageUri);
      // Full replace, not a merge — the AI's response is treated as a
      // complete fresh read, so a field it doesn't return gets cleared to
      // blank rather than leaving whatever was there before. This matters
      // for fields like Parallel that don't exist on every card: if the
      // original OCR pass hallucinated noise into it from a bad photo, the
      // AI correctly seeing nothing there needs to actually clear that
      // noise, not leave it standing because "the AI didn't say anything
      // about it." Tradeoff: if a dealer manually typed a field, then taps
      // Fix with AI again and the AI happens to miss that same field on the
      // second pass, their manual entry gets cleared too — an accepted
      // edge case in exchange for stale OCR garbage never persisting.
      const merged = {
        certNumber: aiFields.certNumber ?? "",
        grade: aiFields.grade ?? "",
        gradeLabel: aiFields.gradeLabel ?? "",
        year: aiFields.year ?? "",
        brand: aiFields.brand ?? "",
        subject: aiFields.subject ?? "",
        cardNumber: aiFields.cardNumber ?? "",
        variety: aiFields.variety ?? "",
      };
      setFields(merged);
      // Replaces, not merges with, any previously-tracked AI keys — reflects
      // this latest read rather than accumulating across repeated taps.
      const filledKeys = new Set(aiFieldKeys(aiFields));
      setAiFilledKeys(filledKeys);
      setEverReviewedByAi(true);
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
  // types a value in, rather than staying red (or under-counted in the
  // "Fields detected" percentage below) until Confirm.
  const liveRecord = {
    ...record,
    certNumber: fields.certNumber.trim(),
    grade: fields.grade.trim(),
    gradeLabel: fields.gradeLabel.trim() || undefined,
    year: fields.year.trim(),
    brand: fields.brand.trim(),
    subject: fields.subject.trim(),
  };
  const missingFields = new Set(getMissingFields(liveRecord));
  // Same weighted formula the initial OCR read used (see
  // engine/normalize.ts's scoreFieldCompleteness) — recomputed live here
  // instead of only ever showing the value frozen at that first read.
  const fieldsDetectedPercent = Math.round(scoreFieldCompleteness(liveRecord) * 100);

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

        {/* Same fixed-height slot swaps content by state, never adds/removes
            an element — matches the reflow-avoidance pattern used in the
            Queue screens. Reviewed-by-AI takes priority over the cache-hit
            message: it's the more recent, more relevant truth about this
            card even if the underlying record came from the permanent cache. */}
        {everReviewedByAi ? (
          <Text style={styles.reviewedByAiBadge}>✨ Reviewed by AI</Text>
        ) : record.meta.readMethod === "cache" ? (
          <Text style={styles.cacheHit}>Already scanned — showing saved data</Text>
        ) : (
          <Text style={[styles.completeness, { color: completenessColor(fieldsDetectedPercent / 100) }]}>
            Fields detected: {fieldsDetectedPercent}%
          </Text>
        )}

        {/* Grader detected from the label. Flipping it re-parses every field
            from the stored raw OCR under the other company's normalizer — see
            handleGraderChange. Also gates the BGS-only Autograph Grade field. */}
        <View style={graderStyles.row}>
          <Text style={styles.fieldLabel}>Grader</Text>
          <View style={graderStyles.segment}>
            {(["PSA", "BGS"] as const).map((g) => (
              <TouchableOpacity
                key={g}
                style={[graderStyles.segmentButton, grader === g && graderStyles.segmentButtonActive]}
                onPress={() => handleGraderChange(g)}
              >
                <Text style={[graderStyles.segmentText, grader === g && graderStyles.segmentTextActive]}>{g}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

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
        {/* BGS dual-graded autographs only — the signature's own grade, kept
            separate from the card grade above. Hidden for PSA. */}
        {grader === "BGS" && (
          <Field label="Autograph Grade" value={autographGrade} onChangeText={setAutographGrade} />
        )}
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
        {/* Display label only — underlying field/state name stays "variety"
            (CardRecord.variety is the output contract, flagged in CLAUDE.md
            as needing explicit confirmation before any shape change, which
            wasn't asked for here). */}
        <Field
          label="Parallel"
          value={fields.variety}
          onChangeText={(v) => setField("variety", v)}
          aiFilled={aiFilledKeys.has("variety")}
        />

        <TouchableOpacity onPress={() => setShowRawText((v) => !v)}>
          <Text style={styles.rawTextToggle}>{showRawText ? "Hide" : "Show"} raw OCR text</Text>
        </TouchableOpacity>
        {showRawText && <Text style={styles.mono}>{record.meta.rawText ?? "(none)"}</Text>}

        {/* Three tiers, in priority order: Confirm (primary, filled) is the
            only full-width filled button now. Fix with AI (secondary) stays
            purple in both states — solid+inviting while there's genuinely
            something for it to do (fields still missing), quiet/outlined
            once the form reads 100% complete, since there's nothing
            outstanding left for it to fix. Retake/Cancel (tertiary) are
            small text links, not buttons, since they're rare exit actions
            that shouldn't compete visually with Confirm. */}
        <TouchableOpacity style={styles.button} onPress={handleConfirm}>
          <Text style={styles.buttonText}>{confirmLabel}</Text>
        </TouchableOpacity>

        {imageUri && (
          <TouchableOpacity
            style={[styles.button, fieldsDetectedPercent === 100 ? styles.fixWithAiOutline : styles.fixWithAiSolid]}
            onPress={handleFixWithAi}
            disabled={isFixingWithAi}
          >
            {isFixingWithAi ? (
              <ActivityIndicator color={fieldsDetectedPercent === 100 ? "#5b3bbf" : "#fff"} />
            ) : (
              <Text style={fieldsDetectedPercent === 100 ? styles.fixWithAiOutlineText : styles.buttonText}>
                ✨ Fix with AI
              </Text>
            )}
          </TouchableOpacity>
        )}

        <View style={pagerStyles.tertiaryRow}>
          {onRetake && (
            <TouchableOpacity onPress={onRetake}>
              <Text style={styles.cancelText}>Retake Photo</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={onCancel}>
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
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
      {/* No "· AI" text suffix — the top-of-form badge already says the
          card was AI-reviewed once. But the label itself still tints
          purple (in addition to the input border) as a stronger per-field
          visual cue than the border alone. */}
      <Text style={[styles.fieldLabel, flagged && styles.fieldLabelFlagged, aiFilled && styles.fieldLabelAiFilled]}>
        {label}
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
  // Retake Photo / Cancel — small text links side by side, not full-width
  // buttons, since they're rare exit actions that shouldn't visually
  // compete with Confirm or Fix with AI.
  tertiaryRow: { flexDirection: "row", justifyContent: "center", gap: 48 },
});

// Display-only — doesn't touch the underlying field value, just how it
// renders here. sharedStyles.input is also used by SettingsScreen
// (spreadsheet ID), which shouldn't be forced uppercase, so this stays
// local to ReviewForm's Field.
const fieldStyles = StyleSheet.create({
  uppercaseInput: { textTransform: "uppercase" },
});

// Two-option segmented control for the grader (PSA/BGS).
const graderStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 },
  segment: { flexDirection: "row", borderWidth: 1, borderColor: "#ccc", borderRadius: 8, overflow: "hidden" },
  segmentButton: { paddingVertical: 8, paddingHorizontal: 22, backgroundColor: "#fff" },
  segmentButtonActive: { backgroundColor: "#3366cc" },
  segmentText: { fontSize: 15, fontWeight: "600", color: "#3366cc" },
  segmentTextActive: { color: "#fff" },
});
