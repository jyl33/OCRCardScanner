import { NormalizedFields } from "../engine";
import { TruthEntry } from "./types";

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export function textContains(rawLines: string[], expected: string): boolean {
  const haystack = normalize(rawLines.join(" \n "));
  return haystack.includes(normalize(expected));
}

export interface FieldResult {
  field: string;
  expected: string;
  ocrTextMatch: boolean;
}

export interface EngineFieldResult {
  field: string;
  expected: string;
  actual: string;
  pass: boolean;
}

// Same loose-match convention as engine/__tests__/normalize.test.ts's
// looseEquals — case/spacing/punctuation shouldn't fail a field that's
// otherwise correct; that's a display nit, not a parse bug.
function looseEquals(a: string, b: string): boolean {
  const clean = (s: string) => s.toLowerCase().replace(/[.\s-]+/g, " ").trim();
  return clean(a) === clean(b);
}

// The engine appends a qualifier onto the displayed grade ("6 (MC)") — strip
// it back off before comparing to truth.json's plain grade, and score the
// qualifier itself separately against truth.qualifiers.
function stripQualifierSuffix(grade: string): string {
  return grade.replace(/\s*\([A-Z]+(?:,\s*[A-Z]+)*\)$/, "").trim();
}

const LOOSE_FIELDS = new Set(["gradeLabel", "brand", "subject", "cardNumber", "variety"]);

/**
 * Scores the real engine's normalized output against known-correct truth
 * data, field by field — the metric that actually matters once the engine
 * exists: not "did OCR see the text somewhere" (scoreOcrTextMatch, Phase 0's
 * metric) but "did the finished pipeline produce the right structured value."
 */
export function scoreEngineFields(fields: NormalizedFields, truth: TruthEntry): EngineFieldResult[] {
  const results: EngineFieldResult[] = [];

  const comparisons: [string, string | undefined, string | undefined][] = [
    ["certNumber", truth.certNumber, fields.certNumber],
    ["grade", truth.grade, stripQualifierSuffix(fields.grade)],
    ["gradeLabel", truth.gradeLabel, fields.gradeLabel],
    ["year", truth.year, fields.year],
    ["brand", truth.brand, fields.brand],
    ["subject", truth.subject, fields.subject],
    ["cardNumber", truth.cardNumber, fields.cardNumber],
    ["variety", truth.variety, fields.variety],
  ];

  for (const [field, expected, actual] of comparisons) {
    if (expected === undefined) continue;
    const actualStr = actual ?? "";
    const pass = LOOSE_FIELDS.has(field) ? looseEquals(actualStr, expected) : actualStr === expected;
    results.push({ field, expected, actual: actualStr, pass });
  }

  if (truth.qualifiers) {
    const expected = [...truth.qualifiers].sort().join(",");
    const actual = [...(fields.qualifiers ?? [])].sort().join(",");
    results.push({ field: "qualifiers", expected, actual, pass: expected === actual });
  }

  return results;
}

/**
 * Scores whether the raw OCR output contains each expected truth value,
 * regardless of whether we've written a parser for that field yet. This is
 * the primary Phase 0 metric: it isolates OCR read quality from parse logic.
 */
export function scoreOcrTextMatch(rawLines: string[], truth: TruthEntry): FieldResult[] {
  const fields: [string, string | undefined][] = [
    ["certNumber", truth.certNumber],
    ["grade", truth.grade],
    ["gradeLabel", truth.gradeLabel],
    ["year", truth.year],
    ["brand", truth.brand],
    ["subject", truth.subject],
    ["cardNumber", truth.cardNumber],
    ["variety", truth.variety],
  ];

  return fields
    .filter((f): f is [string, string] => !!f[1])
    .map(([field, expected]) => ({
      field,
      expected,
      ocrTextMatch: textContains(rawLines, expected),
    }));
}
