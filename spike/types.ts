export interface TruthEntry {
  /** Freeform label for grouping results by label era, e.g. "1990s red label", "modern black label". */
  era?: string;
  certNumber: string;
  grade: string;
  /** Descriptive grade text on the label, e.g. "GEM MT", "MINT", "NM-MT" — scored separately from the numeric grade. */
  gradeLabel?: string;
  year: string;
  brand: string;
  subject: string;
  cardNumber?: string;
  variety?: string;
  qualifiers?: string[];
}

/** Keyed by sample id (image filename without extension). */
export type TruthFile = Record<string, TruthEntry>;
