import { linesFromObservations, normalizeLabel } from "./normalize";
import { onDeviceOcrReader } from "./ocr";
import { CardRecord, SchemaVersion } from "./schema";
import { OcrReader, ReadInput, ReadOutcome, TextObservation } from "./types";

const SCHEMA_VERSION: SchemaVersion = 2;

/**
 * Single-item, async read: OCR -> normalize -> CardRecord. The grader (PSA/BGS)
 * is detected from the label and drives which normalizer runs. No cache, no
 * barcode, no cloud fallback yet — those are separate readers that will sit
 * behind the same OcrReader/ReadOutcome shape (build order steps 5, 7, 8).
 *
 * A low-confidence read still returns `status: "ok"` — the record is real,
 * just uncertain, and belongs in front of a human on the confirm/correct
 * screen, not blocked here. Only "nothing to work with at all" (OCR threw,
 * or returned zero text) becomes a needs-user-action error asking for a retake.
 */
export async function readCard(input: ReadInput, reader: OcrReader = onDeviceOcrReader): Promise<ReadOutcome> {
  let observations: TextObservation[];
  try {
    observations = await reader.readObservations(input.imageUri);
  } catch (err) {
    return {
      status: "error",
      id: input.id,
      kind: "needs-user-action",
      message: err instanceof Error ? err.message : String(err),
    };
  }

  if (observations.length === 0) {
    return {
      status: "error",
      id: input.id,
      kind: "needs-user-action",
      message: "No text detected in image",
    };
  }

  const { fields, confidence, grader } = normalizeLabel(observations);

  const record: CardRecord = {
    schemaVersion: SCHEMA_VERSION,
    grader,
    ...fields,
    meta: {
      readMethod: "on-device-ocr",
      confidence,
      timestamp: new Date().toISOString(),
      rawText: linesFromObservations(observations).join("\n"),
    },
  };

  return { status: "ok", id: input.id, record };
}
