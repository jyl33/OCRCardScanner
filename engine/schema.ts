// The output contract. Every adapter (CSV, Sheets, ...) maps from this single
// shape. Confirmed with the user on 2026-07-07 — see docs/brief.md. Treat any
// change to field shapes here as a schema-version bump, not a silent edit,
// because the cert cache this feeds is meant to be permanent.

// 2 adds "BGS" to `grader` (BGS slab support). The union widening is
// backward-compatible — every stored v1 record is a PSA record and remains a
// valid v2 record untouched — so getCert needs no active migration; the bump
// just marks the record generation for any future one that isn't compatible.
export type SchemaVersion = 1 | 2;

export type ReadMethod =
  | "cache"
  | "barcode"
  | "on-device-ocr"
  | "cloud-ocr"
  | "psa-api";

export interface CardRecord {
  schemaVersion: SchemaVersion;
  /** Grading company. Detected from the label; drives which normalizer ran. */
  grader: "PSA" | "BGS";

  /** Digits only, normalized. Leading zeros preserved. */
  certNumber: string;
  /** As graded: "10", "8.5", "AUTHENTIC". String because grades aren't always numeric. */
  grade: string;
  /** Descriptive grade text from the label, if present: "GEM MT", "MINT". */
  gradeLabel?: string;

  /** As printed on the label, e.g. "1986" or "1986-87" — not coerced to a single year. */
  year: string;
  /** Set/brand, e.g. "Topps Chrome". Kept distinct from sibling sets like "Topps Update". */
  brand: string;
  /** Player/subject name, normalized casing. */
  subject: string;
  cardNumber?: string;
  /**
   * Free text for anything on the label modifying the base card: parallel/insert
   * name ("Refractor", "Fireworks"), print-run suffix ("M/B" = Mega Box), or a
   * printed error/anomaly notation ("Black Box Over Error"). PSA doesn't
   * structurally separate these on the label, so this stays one field rather
   * than guessing a taxonomy before we've seen enough real labels to design one.
   */
  variety?: string;
  /** Grading qualifiers appended to the grade, e.g. ["OC"]. */
  qualifiers?: string[];
  /**
   * BGS dual-graded autograph slabs carry a second grade for the signature
   * (e.g. overall "9.5" with autograph "10"). Kept separate from `grade` so the
   * card grade isn't conflated with the auto grade. Absent on everything else.
   */
  autographGrade?: string;

  meta: {
    readMethod: ReadMethod;
    /** 0-1, engine's confidence in this read. Below-threshold reads should surface for human correction. */
    confidence: number;
    /** ISO 8601, when this record was produced. */
    timestamp: string;
    /**
     * Raw OCR output, kept because it's text (not an image) and lets a future
     * schemaVersion re-parse a cached record instead of forcing a re-scan.
     */
    rawText?: string;
  };
}
