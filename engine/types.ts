import { CardRecord } from "./schema";

/**
 * One captured photo, ready to be read. The id is assigned by the caller at
 * capture time (not here) and must stay stable through the whole pipeline —
 * results can resolve out of order, and the id is what reconciles a result
 * back to the right card. imageUri is a transient local file reference; the
 * engine never persists the image itself.
 */
export interface ReadInput {
  id: string;
  imageUri: string;
}

/**
 * Distinguishes failures a caller should silently retry (network blip, cloud
 * timeout) from ones that need a human to re-take the photo. Every reader in
 * the fallback chain (on-device OCR today, cloud/barcode/cache later) reports
 * through this same shape so a queue built later doesn't need per-reader
 * failure handling.
 */
export type ReadFailureKind = "retryable" | "needs-user-action";

export type ReadOutcome =
  | { status: "ok"; id: string; record: CardRecord }
  | { status: "error"; id: string; kind: ReadFailureKind; message: string };

/**
 * One detected line of text plus where it sits on the image (normalized
 * 0-1, top-left origin, Y increasing downward) and how confident the OCR
 * engine is in that specific read. The position is what lets normalize.ts
 * reconstruct row/column layout instead of trusting whatever order the OCR
 * engine happened to return results in — see engine/normalize.ts.
 */
export interface TextObservation {
  text: string;
  confidence: number;
  boundingBox: { x: number; y: number; width: number; height: number };
}

/** A source of raw label text. on-device OCR today; cloud OCR later behind the same interface. */
export interface OcrReader {
  readObservations(imageUri: string): Promise<TextObservation[]>;
}
