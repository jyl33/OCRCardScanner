import { CardRecord } from "./schema";
import { TextObservation } from "./types";

export type NormalizedFields = Omit<CardRecord, "schemaVersion" | "grader" | "meta">;

export interface NormalizeResult {
  fields: NormalizedFields;
  confidence: number;
}

const YEAR_LEAD = /^((?:19|20)\d{2}(?:-\d{2,4})?)\s*(.*)$/;
const BARE_YEAR = /((?:19|20)\d{2}(?:-\d{2,4})?)/;
// Lower bound is 5, not 6, to catch older/unpadded PSA certs (modern labels
// zero-pad to 8+, but not all vintage slabs do — a bare 5-digit cert was
// otherwise dropped, which also collapsed the anchor boundary downstream).
// Not lowered to 4: standalone 4-digit numbers collide too readily with
// card-art noise (power/HP values like "6000") and unhashed card numbers.
const CERT_NUMBER = /^\d{5,10}$/;
// Fallback when the cert number's row merged with neighboring text (e.g.
// "PSA 47964340") — the same row-merging behavior that motivated
// TRAILING_CARD_NUMBER and GRADE_LABEL_WITH_NUMBER, just landing on the cert
// row this time. Only used when no line is a clean, standalone cert number.
const CERT_NUMBER_EMBEDDED = /(?:^|\s)(\d{5,10})(?:\s|$)/;
// "/" or "//" alongside the literal "#" — Vision sometimes misreads the "#"
// glyph as one or two slashes (confirmed on real captures: printed "#001"
// came back as both "//001" and, on a different card, "/001"). Without
// this, the line/suffix matches neither pattern, so the card number is
// silently lost and the "/001"/"//001" text is left stuck as unrecovered
// garbage on whatever field it trails (usually brand). The required \s+
// before this in TRAILING_CARD_NUMBER keeps it from misfiring on a
// legitimate single "/" inside compound brand/variety text (e.g.
// "Warlords/Sea", "Fa/Deoxys") — those are always directly attached with no
// preceding space, unlike a printed "#" which always has one.
const CARD_NUMBER_LINE = /^(?:#|\/{1,2})\s*([A-Za-z0-9-]+)$/;
const TRAILING_CARD_NUMBER = /^(.*\S)\s+(?:#|\/{1,2})\s*([A-Za-z0-9-]+)$/;
// Vision sometimes renders the hyphen in compound grade words as a wider
// Unicode dash (en dash "–", etc.) rather than a plain ASCII hyphen —
// accept any of them, not just "-".
const DASH = "[-\\u2010-\\u2015]";
// Trailing "+" is PSA's half-point-plus qualifier on the grade label itself
// (e.g. "NM-MT+" paired with grade "8.5") — distinct from the OC/MC-style
// qualifier codes below, which trail the *number* instead. Kept inside the
// capturing group (not appended outside it) so it's preserved in the
// displayed grade label, matching what's actually printed on the card. Real
// captures print this with a space before the "+" too ("NM +", "EX – MT
// +"), so a preceding \s* is allowed, not just a bare "+".
// "NM" (Near Mint, grade 7) is its own distinct label from "NM-MT" (Near
// Mint-Mint, grade 8) — listed after NM-MT so a full "NM-MT" is tried
// first and "NM" doesn't just match the leading half of it (regex
// backtracking would sort this out either way, but this keeps intent clear).
// "AUTHENTIC" carries an optional sub-designation on some slabs ("Authentic
// Altered", "Authentic Trimmed") — accept it so the whole label is recognized
// rather than failing to match and losing the grade label entirely. Extend the
// sub-designation list as real ones turn up. isAuthenticLabel() below still
// treats every Authentic variant as no-numeric-grade.
const GRADE_WORD = `((?:GEM\\s*${DASH}?\\s*MT|MINT|NM\\s*${DASH}?\\s*MT|NM|EX\\s*${DASH}?\\s*MT|VG\\s*${DASH}?\\s*EX|EX|VG|GOOD|FR|PR|AUTHENTIC(?:\\s+(?:ALTERED|TRIMMED))?)\\s*\\+?)`;
const GRADE_LABEL = new RegExp(`^${GRADE_WORD}$`, "i");
// Grading qualifiers PSA appends after the grade number, e.g. "8 OC" or,
// just as often, parenthesized with no space at all: "6(MC)". Not exhaustive
// — extend as real qualifier-bearing labels turn up (same caveat as
// variety's taxonomy above).
const QUALIFIER_CODE = "(OC|MC|MK|PD|ST|OF)";
const OPTIONAL_QUALIFIER_SUFFIX = `(?:\\s*\\(?${QUALIFIER_CODE}\\)?)?`;
// OCR sometimes groups the grade label and number as one text block ("NM-MT 8")
// instead of two separate lines — handle both shapes. A trailing qualifier code
// rides along the same way when present.
const GRADE_LABEL_WITH_NUMBER = new RegExp(`^${GRADE_WORD}\\s+(\\d{1,2}(?:\\.\\d)?)${OPTIONAL_QUALIFIER_SUFFIX}$`, "i");
const GRADE_NUMBER = new RegExp(`^(\\d{1,2}(?:\\.\\d)?)${OPTIONAL_QUALIFIER_SUFFIX}$`, "i");
const PSA_LITERAL = /^PSA\.?$/i;
// "Authentic" is the one grade label that, by definition, never has a numeric
// grade alongside it — a trailing number on an Authentic label is something
// else (most often a print-run suffix like "/25" with the slash dropped by
// OCR), never a grade. Everything else in GRADE_WORD does expect a number.
// startsWith, not equality, so the sub-designated variants ("AUTHENTIC
// ALTERED", "AUTHENTIC TRIMMED") get the same no-numeric-grade treatment.
function isAuthenticLabel(label: string | undefined): boolean {
  return !!label && label.startsWith("AUTHENTIC");
}
// Two-column labels (a right-side cell sharing a row with subject) get row-
// merged into one line before this ever runs — see groupIntoRows. When that
// happens, the grade label ends up trailing the subject text instead of on
// its own line, e.g. "CAM REDDISH GEM MT".
const SUBJECT_TRAILING_GRADE_LABEL = new RegExp(`^(.*\\S)\\s+${GRADE_WORD}$`, "i");
// Same row-merging, but the grade number rode along too (common on older
// labels with a narrower layout), e.g. "WADE BOGGS NM-MT 8" — grade label
// alone wouldn't match here since GRADE_WORD isn't at the end of the line.
const SUBJECT_TRAILING_GRADE_LABEL_WITH_NUMBER = new RegExp(
  `^(.*\\S)\\s+${GRADE_WORD}\\s+(\\d{1,2}(?:\\.\\d)?)${OPTIONAL_QUALIFIER_SUFFIX}$`,
  "i"
);
// Same idea for the grade number, but trailing the variety line instead —
// two-column labels can put grade label and grade number on different rows,
// each merged with a different left-column neighbor.
const TRAILING_GRADE_NUMBER = new RegExp(`^(.*\\S)\\s+(\\d{1,2}(?:\\.\\d)?)${OPTIONAL_QUALIFIER_SUFFIX}$`, "i");

// Every PSA grade label encodes exactly one numeric grade — the label *is* the
// grade in words — so when OCR captures the label but drops the big grade digit
// (seen on a real capture: a 1999 Pokemon Charizard PSA PR 1 whose thin "1" in
// the grade box never registered, leaving only the "PR" word), the number can be
// recovered from the label with no ambiguity. Keys are canonical cleanGradeLabel
// output. Authentic is intentionally absent — it carries no numeric grade.
const GRADE_LABEL_TO_NUMBER: Record<string, string> = {
  "GEM MT": "10",
  MINT: "9",
  "NM-MT+": "8.5",
  "NM-MT": "8",
  "NM+": "7.5",
  NM: "7",
  "EX-MT+": "6.5",
  "EX-MT": "6",
  "EX+": "5.5",
  EX: "5",
  "VG-EX+": "4.5",
  "VG-EX": "4",
  "VG+": "3.5",
  VG: "3",
  "GOOD+": "2.5",
  GOOD: "2",
  FR: "1.5",
  PR: "1",
};

/**
 * Groups OCR text observations into rows by vertical position, then sorts
 * each row left-to-right. Two-column PSA labels (year/brand paired with a
 * card number on the same row, subject paired with a grade label, etc.) can
 * have their cells detected as separate observations in an order that
 * doesn't match reading order — this reconstructs the physical row layout
 * from bounding-box position instead of trusting the OCR engine's result
 * order. A row groups observations whose vertical centers fall within 60%
 * of the row's average text height of each other; exact enough for PSA
 * label spacing without being so tight that OCR's own imprecision splits a
 * single physical row into two.
 */
export function groupIntoRows(observations: TextObservation[]): TextObservation[][] {
  const centerY = (o: TextObservation) => o.boundingBox.y + o.boundingBox.height / 2;
  const sorted = [...observations].sort((a, b) => centerY(a) - centerY(b));

  const rows: TextObservation[][] = [];
  for (const obs of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow) {
      const avgCenter = lastRow.reduce((sum, o) => sum + centerY(o), 0) / lastRow.length;
      const avgHeight = lastRow.reduce((sum, o) => sum + o.boundingBox.height, 0) / lastRow.length;
      if (Math.abs(centerY(obs) - avgCenter) <= avgHeight * 0.6) {
        lastRow.push(obs);
        continue;
      }
    }
    rows.push([obs]);
  }

  for (const row of rows) {
    row.sort((a, b) => a.boundingBox.x - b.boundingBox.x);
  }

  return rows;
}

function rowsToLines(rows: TextObservation[][]): string[] {
  return rows
    .map((row) =>
      row
        .map((o) => o.text.trim())
        .filter((t) => t.length > 0)
        .join(" ")
    )
    .filter((line) => line.length > 0);
}

/**
 * Row-reconstructed text lines, exported for readCard.ts to build the
 * record's rawText from — the row/column-corrected order is strictly more
 * useful to keep than Vision's raw, sometimes-scrambled result order, with
 * no information loss (nothing is dropped, only reordered and merged).
 */
export function linesFromObservations(observations: TextObservation[]): string[] {
  return rowsToLines(groupIntoRows(observations.filter((o) => o.text.trim().length > 0)));
}

/**
 * Parses OCR text observations from a PSA label into best-effort structured
 * fields plus a confidence score. Always returns a complete NormalizedFields
 * shape (required fields default to "" when unknown) so the caller can
 * always emit a CardRecord — low confidence is the signal for human
 * correction, not a thrown error. Built against and validated by
 * engine/__tests__/fixtures.ts, which holds real OCR output from 20 real PSA
 * labels (Phase 0 spike) plus row/column layout variation found afterward.
 *
 * Known gaps (see fixtures.ts for the specific cases): a variety/parallel
 * suffix merged onto the year/brand line (e.g. "2024 BOWMAN CHROME M/B") is
 * not recovered — distinguishing it from legitimate multi-word brand names
 * (e.g. "TOPPS CHROME UCC") needs more label samples than we have yet to do
 * reliably. Left as free text rather than guessed.
 */
export function normalizePsaLabel(observations: TextObservation[]): NormalizeResult {
  return normalizePsaLabelLines(linesFromObservations(observations));
}

// Lines-based core, split out so the Review screen can re-parse from a record's
// stored `meta.rawText` (which is exactly these reconstructed lines joined by
// "\n") without needing the original observations — see normalizeAsGrader.
function normalizePsaLabelLines(lines: string[]): NormalizeResult {
  // ---- Cert number: the one unambiguous bottom anchor. Everything below it is
  // card-art / repeated noise, never label content, so it also bounds the region
  // the rest of this scans. ----
  const cert = extractCert(lines);
  const boundary = cert.lineIndex >= 0 ? cert.lineIndex : lines.length;

  // ---- Per-line anchor extraction ----
  // Every self-identifying token — year, card number ("#12"), grade label
  // (closed vocabulary), the "PSA" logo, barcode/decorative noise — is stripped
  // from whatever line OCR merged it onto, wherever that is, leaving prose
  // "residual" text per line. Field roles (brand / subject / variety) are then
  // assigned from those residuals by position. Because the anchors are consumed
  // in place, one that merged onto a neighbour's row no longer displaces that
  // neighbour — which is what the old per-merge-pattern branches existed to undo.
  const residual: string[] = new Array(boundary).fill("");
  // A line consumed *entirely* by a role anchor (card number / grade label /
  // "PSA") ends the variety region below it. A bare grade number does NOT — on
  // an Authentic label that number is a print-run suffix that stays as variety.
  const isBoundaryAnchor: boolean[] = new Array(boundary).fill(false);
  // A line that is just a grade number ("8", "10", "8 OC"). Kept in residual so
  // an Authentic print-run number survives as variety, but flagged so it never
  // becomes the subject and can be claimed as the grade below.
  const isBareGradeNumber: boolean[] = new Array(boundary).fill(false);

  let year: string | undefined;
  let yearLineIndex = -1;
  let cardNumber: string | undefined;
  let gradeLabel: string | undefined;
  let gradeLabelLineIndex = -1;
  let grade = "";
  let qualifiers: string[] | undefined;

  for (let i = 0; i < boundary; i++) {
    let text = lines[i];

    // Year — the first line that carries one; the rest of that line is the brand.
    if (yearLineIndex < 0) {
      const y = stripLeadingYear(text);
      if (y.year) {
        year = y.year;
        yearLineIndex = i;
        text = y.rest;
      }
    }

    // Card number ("#12" / "/12", whole-line or trailing prose). First one wins.
    const cn = takeCardNumber(text);
    if (cn) {
      if (cardNumber === undefined) cardNumber = cn.cardNumber;
      if (cn.rest === "") isBoundaryAnchor[i] = true;
      text = cn.rest;
    }

    // Grade label (+ number if it rode along on the same line). First one wins.
    if (gradeLabel === undefined) {
      const gl = takeGradeLabel(text);
      if (gl) {
        gradeLabel = gl.gradeLabel;
        gradeLabelLineIndex = i;
        if (gl.grade && !isAuthenticLabel(gradeLabel)) {
          grade = gl.grade;
          if (gl.qualifier) qualifiers = [gl.qualifier];
        }
        if (gl.rest === "") isBoundaryAnchor[i] = true;
        text = gl.rest;
      }
    }

    // "PSA" logo / barcode / decorative noise — not prose. PSA bounds the
    // variety region; barcode/decorative are merely skipped (they can appear
    // between two real variety lines).
    const cleaned = stripStrayGlyphs(text).trim();
    if (cleaned && PSA_LITERAL.test(cleaned)) {
      isBoundaryAnchor[i] = true;
      text = "";
    } else if (cleaned && (isDecorativeNoise(cleaned) || isLikelyBarcodeNoise(cleaned))) {
      text = "";
    } else {
      text = cleaned;
    }

    if (text && GRADE_NUMBER.test(text)) {
      isBareGradeNumber[i] = true;
    }

    residual[i] = text;
  }

  const brand = yearLineIndex >= 0 ? residual[yearLineIndex] : "";

  // ---- Subject = the first prose residual below the year/brand line ----
  // (skipping bare grade-number lines, which are never the subject). Falls to
  // line 1 when no year was found, matching where the subject otherwise sits.
  const afterBrandLine = yearLineIndex >= 0 ? yearLineIndex : 0;
  let subjectLineIndex = -1;
  for (let i = afterBrandLine + 1; i < boundary; i++) {
    if (residual[i] !== "" && !isBareGradeNumber[i]) {
      subjectLineIndex = i;
      break;
    }
  }

  // ---- Grade number, when the label didn't already carry it ----
  // Scanned bottom-up from just below the grade label (or the subject, if no
  // label line): the grade number is the lowest 1-10 value above the cert —
  // either a bare line ("8") or trailing a two-column prose row ("SHOHEI
  // OHTANI 10"). Skipped for Authentic, which never has a numeric grade, so its
  // trailing print-run number is left in residual to become variety.
  if (!grade && !isAuthenticLabel(gradeLabel)) {
    const scanStart = (gradeLabelLineIndex >= 0 ? gradeLabelLineIndex : subjectLineIndex) + 1;
    for (let i = boundary - 1; i >= Math.max(scanStart, 0); i--) {
      if (isBareGradeNumber[i]) {
        const m = residual[i].match(GRADE_NUMBER)!;
        grade = m[1];
        if (m[2]) qualifiers = [m[2].toUpperCase()];
        residual[i] = "";
        break;
      }
      const trailing = residual[i].match(TRAILING_GRADE_NUMBER);
      if (trailing) {
        grade = trailing[2];
        if (trailing[3]) qualifiers = [trailing[3].toUpperCase()];
        residual[i] = trailing[1].trim();
        break;
      }
    }

    // Fallback: PSA's right-side grade box stacks the label over the big number,
    // and OCR's row banding can place that number *above* the label line, out of
    // reach of the below-label scan above. When a label was found but no number
    // rode with it or sat below it, claim the nearest bare grade-number line
    // above the label: it's the other half of the same box.
    if (!grade && gradeLabelLineIndex >= 0) {
      for (let i = gradeLabelLineIndex - 1; i > yearLineIndex; i--) {
        if (!isBareGradeNumber[i]) continue;
        const m = residual[i].match(GRADE_NUMBER)!;
        grade = m[1];
        if (m[2]) qualifiers = [m[2].toUpperCase()];
        residual[i] = "";
        break;
      }
    }

    // Last resort: the grade digit never made it into the OCR at all — not above,
    // below, or beside the label (confirmed on real low-grade captures where the
    // thin grade box digit fails to register). The label alone determines the
    // grade on the PSA scale, so derive it. Deterministic, and the human review
    // step still lets it be corrected before export.
    if (!grade && gradeLabel) {
      const derived = GRADE_LABEL_TO_NUMBER[gradeLabel];
      if (derived) grade = derived;
    }
  }

  const subject = subjectLineIndex >= 0 ? residual[subjectLineIndex] : "";

  // ---- Variety = prose residuals below the subject, up to the first role
  // anchor (grade label / card# / PSA). Bare grade numbers and barcode noise
  // are skipped, not treated as boundaries. ----
  let variety: string | undefined;
  if (subjectLineIndex >= 0) {
    const parts: string[] = [];
    for (let i = subjectLineIndex + 1; i < boundary; i++) {
      if (isBoundaryAnchor[i]) break;
      if (residual[i] === "") continue;
      parts.push(residual[i]);
    }
    if (parts.length > 0) variety = parts.join(" ");
  }

  // Text that shared the cert row (e.g. a "UPDATE" set continuation) is label
  // content too — append it so it isn't lost to the cert boundary. Appended
  // rather than prepended since any variety-window text is the more specific
  // parallel/insert name.
  if (cert.rowRemainder) {
    variety = variety ? `${variety} ${cert.rowRemainder}` : cert.rowRemainder;
  }

  // Qualifiers ride along with the grade on the label itself ("6(MC)"), so
  // the displayed grade includes them too — qualifiers stays populated
  // alongside it as structured data for anything that wants just the code.
  const gradeWithQualifiers = qualifiers && qualifiers.length > 0 ? `${grade} (${qualifiers.join(", ")})` : grade;

  const fields: NormalizedFields = {
    certNumber: cert.certNumber,
    grade: gradeWithQualifiers,
    gradeLabel,
    year: year ?? "",
    brand,
    subject,
    cardNumber,
    variety,
    qualifiers,
  };

  const confidence = scoreFieldCompleteness(fields);

  return { fields, confidence };
}

// Cert number + the bottom boundary of label content. Prefers a clean
// standalone line; falls back to a number embedded in a merged row (e.g. "PSA
// 47964340"), capturing any non-logo text that shared that row (a set-name
// continuation like "UPDATE") for variety.
function extractCert(lines: string[]): { certNumber: string; lineIndex: number; rowRemainder?: string } {
  const idx = lines.findIndex((l) => CERT_NUMBER.test(l));
  if (idx >= 0) return { certNumber: lines[idx], lineIndex: idx };

  const embeddedIndex = lines.findIndex((l) => CERT_NUMBER_EMBEDDED.test(l));
  if (embeddedIndex >= 0) {
    const line = lines[embeddedIndex];
    const certNumber = line.match(CERT_NUMBER_EMBEDDED)![1];
    const remainder = stripStrayGlyphs(line.replace(certNumber, "").trim());
    // Require a letter so a bare numeric artifact sharing the row (e.g. a
    // "6000" power value) isn't mistaken for label text; drop the "PSA" logo
    // and OCR'd barcode blobs.
    const rowRemainder =
      remainder &&
      /[A-Za-z]/.test(remainder) &&
      !PSA_LITERAL.test(remainder) &&
      !isDecorativeNoise(remainder) &&
      !isLikelyBarcodeNoise(remainder)
        ? remainder
        : undefined;
    return { certNumber, lineIndex: embeddedIndex, rowRemainder };
  }

  return { certNumber: "", lineIndex: -1 };
}

// Splits a leading year token off a line, returning the year and the remaining
// (brand) text. Tries the anchored "year ..." shape first, then a year appearing
// anywhere on the line (a leading logo can push the year off column 0).
function stripLeadingYear(line: string): { year?: string; rest: string } {
  const lead = line.match(YEAR_LEAD);
  if (lead) return { year: lead[1], rest: stripStrayGlyphs(lead[2]) };

  const bare = line.match(BARE_YEAR);
  if (bare) {
    const rest = line.slice((bare.index ?? 0) + bare[0].length).trim();
    return { year: bare[1], rest: stripStrayGlyphs(rest) };
  }

  return { rest: line };
}

// Strips a card number ("#12" / "/12", whole-line or trailing prose) off a
// line, returning the number and the remaining prose. Null if there's none.
function takeCardNumber(text: string): { cardNumber: string; rest: string } | null {
  const whole = text.match(CARD_NUMBER_LINE);
  if (whole) return { cardNumber: whole[1].toUpperCase(), rest: "" };

  const trailing = text.match(TRAILING_CARD_NUMBER);
  if (trailing) return { cardNumber: trailing[2].toUpperCase(), rest: trailing[1].trim() };

  return null;
}

// Strips a grade label (and the grade number, if it rode along on the same
// line) off a line, returning them and the remaining prose. Handles both the
// whole-line shapes ("GEM MT", "NM-MT 8") and the trailing shapes where the
// label merged onto prose ("CAM REDDISH GEM MT", "WADE BOGGS NM-MT 8"). Null if
// there's no grade label.
function takeGradeLabel(
  text: string
): { gradeLabel: string; grade?: string; qualifier?: string; rest: string } | null {
  const wholeWithNumber = text.match(GRADE_LABEL_WITH_NUMBER);
  if (wholeWithNumber) {
    return { gradeLabel: cleanGradeLabel(wholeWithNumber[1]), grade: wholeWithNumber[2], qualifier: wholeWithNumber[3]?.toUpperCase(), rest: "" };
  }

  const whole = text.match(GRADE_LABEL);
  if (whole) return { gradeLabel: cleanGradeLabel(whole[1]), rest: "" };

  const trailingWithNumber = text.match(SUBJECT_TRAILING_GRADE_LABEL_WITH_NUMBER);
  if (trailingWithNumber) {
    return {
      gradeLabel: cleanGradeLabel(trailingWithNumber[2]),
      grade: trailingWithNumber[3],
      qualifier: trailingWithNumber[4]?.toUpperCase(),
      rest: trailingWithNumber[1].trim(),
    };
  }

  const trailing = text.match(SUBJECT_TRAILING_GRADE_LABEL);
  if (trailing) return { gradeLabel: cleanGradeLabel(trailing[2]), rest: trailing[1].trim() };

  return null;
}

// ============================================================================
// BGS (Beckett) labels
// ============================================================================
// BGS slabs lay out differently from PSA: a vertical BECKETT logo, then
// year/brand, an optional insert/parallel line, then a "#<num> <player>" line
// (the card number LEADS the subject, unlike PSA), a 2x2 subgrade grid
// (centering / corners / edges / surface — ignored; only the overall grade is
// kept), and a right-hand cluster of the overall grade number, its label, and
// the cert. Built against two hand-modeled sample labels — harden against real
// captures (raw OCR row-clustering of the subgrade grid and the big grade digit
// is the main unknown), same Phase-0 loop the PSA normalizer went through.

const BGS_LOGO = /\b(?:BECKETT|BGS)\b/i;
const BGS_LOGO_STRIP = /\b(?:BECKETT|BGS)\b\.?/gi;
const BGS_SUBGRADE = /\b(?:CENTERING|CORNERS|EDGES|SURFACE)\b/i;
// BGS grade vocabulary: 10 Pristine, 9.5 Gem Mint, 9 Mint, 8.5/8 NM-MT, ... Its
// own list rather than reusing GRADE_WORD because "GEM MINT" (BGS 9.5) is a
// different label from PSA's "GEM MT" (10).
const BGS_GRADE_WORD = `(PRISTINE|GEM\\s*MINT|MINT|NM\\s*${DASH}?\\s*MT|NM|EX\\s*${DASH}?\\s*MT|EX|VG\\s*${DASH}?\\s*EX|VG|GOOD|FAIR|POOR|AUTHENTIC(?:\\s+(?:ALTERED|TRIMMED))?)`;
// The grade label sits wherever OCR put it — its own line ("PRISTINE"), trailing
// the top subgrade row ("... CORNERS 9.5 GEM MINT"), or inline on the subject
// row — so it's searched anywhere on a line. Word-bounded so "EX" (BGS grade 4)
// doesn't match inside a name like "ALEX".
const BGS_GRADE_WORD_SEARCH = new RegExp(`\\b${BGS_GRADE_WORD}\\b`, "i");
// Global variant, for scrubbing a grade word that bled onto the subject row.
const BGS_GRADE_WORD_STRIP = new RegExp(`\\b${BGS_GRADE_WORD}\\b`, "gi");
// A subgrade cell ("CENTERING 10", "SURFACE 9.5"). Stripped off every line since
// OCR sometimes inlines the whole grid onto the subject/insert row. The trailing
// \b stops the number from eating into a longer run — e.g. a cert that directly
// follows a dropped subgrade value ("SURFACE 0012889329").
const BGS_SUBGRADE_SEQ = /\b(?:CENTERING|CORNERS|EDGES|SURFACE)\s+\d{1,2}(?:\.\d)?\b/gi;
// Autograph marker; OCR sometimes pluralizes it ("AUTOGRAPHS").
const BGS_AUTOGRAPH = /\bAUTOGRAPHS?\b/i;
// A standalone grade value (1-10, half steps) in prose — used to pull an
// autograph grade off an insert row ("AUTOGRAPHS BLACKOUT 10"). Bounded to a
// real grade so it won't grab a serial/print-run number.
const BGS_LONE_GRADE = /(?:^|\s)(10|[1-9](?:\.\d)?)(?=\s|$)/;
// Subject row: "#<card> <player> [insert] <grade> [autoGrade]". Matching from
// the "#" ignores any logo ("B") or parallel-color word that OCR prefixed.
const BGS_SUBJECT_LINE = /#\s*([A-Za-z0-9]+)\s+(.+\S)\s*$/;
// One or two grade numbers trailing the subject row: "9.5", or "9.5 10" on a
// dual-graded autograph (overall then autograph).
const BGS_TRAILING_GRADES = /\s+(\d{1,2}(?:\.\d)?)(?:\s+(\d{1,2}(?:\.\d)?))?\s*$/;
const FILENAME_LIKE = /\.(?:webp|jpe?g|png|heic|heif|gif)$/i;

/** Which grading company's label this is, inferred from OCR cues. Defaults to PSA. */
export function detectGrader(observations: TextObservation[]): "PSA" | "BGS" {
  const text = linesFromObservations(observations).join(" ").toUpperCase();
  // The BECKETT/BGS logo is the primary cue; the subgrade vocabulary is a
  // strong fallback for when the logo doesn't OCR cleanly.
  if (BGS_LOGO.test(text) || BGS_SUBGRADE.test(text)) return "BGS";
  return "PSA";
}

/** Detects the grader and routes to the matching normalizer, tagging the result. */
export function normalizeLabel(observations: TextObservation[]): NormalizeResult & { grader: "PSA" | "BGS" } {
  const grader = detectGrader(observations);
  const result = grader === "BGS" ? normalizeBgsLabel(observations) : normalizePsaLabel(observations);
  return { ...result, grader };
}

/**
 * Re-parses a record's stored raw OCR text under an explicitly chosen grader —
 * the Review screen's grader override. `rawText` is exactly the reconstructed
 * lines the original read used (linesFromObservations(...).join("\n")), so this
 * reproduces that read's field extraction without the original observations.
 */
export function normalizeAsGrader(rawText: string, grader: "PSA" | "BGS"): NormalizeResult {
  const lines = rawText.split("\n").filter((line) => line.trim().length > 0);
  return grader === "BGS" ? normalizeBgsLabelLines(lines) : normalizePsaLabelLines(lines);
}

export function normalizeBgsLabel(observations: TextObservation[]): NormalizeResult {
  return normalizeBgsLabelLines(linesFromObservations(observations));
}

// Lines-based core (see normalizePsaLabelLines) so the Review screen can
// re-parse from stored raw OCR text when the grader is overridden.
function normalizeBgsLabelLines(lines: string[]): NormalizeResult {
  // Strip subgrade cells ("CENTERING 10", "SURFACE 9.5") off every line first —
  // they're noise, and OCR sometimes inlines the whole grid onto the subject or
  // insert row. The grade label / cert that share those rows survive.
  const clean = lines.map((l) => l.replace(BGS_SUBGRADE_SEQ, " ").replace(/\s+/g, " ").trim());

  const cert = extractCert(clean);
  const boundary = cert.lineIndex >= 0 ? cert.lineIndex : clean.length;

  // The "AUTOGRAPH(S)" marker can land anywhere — the insert row, or the cert
  // row below the field boundary — so scan every line, not just the label body.
  const hasAutograph = clean.some((l) => BGS_AUTOGRAPH.test(l));

  let year: string | undefined;
  let yearLineIndex = -1;
  let brand = "";
  let cardNumber: string | undefined;
  let subject = "";
  let subjectLineIndex = -1;
  let gradeLabel: string | undefined;
  let grade = "";
  let autographGrade: string | undefined;

  for (let i = 0; i < boundary; i++) {
    const line = clean[i];

    // Year + brand — the first line carrying a year.
    if (yearLineIndex < 0) {
      const y = stripLeadingYear(line);
      if (y.year) {
        year = y.year;
        yearLineIndex = i;
        brand = y.rest;
        continue;
      }
    }

    // Overall grade label — the BGS grade word wherever it landed (its own row,
    // trailing the subgrade row, or inline on the subject row).
    if (gradeLabel === undefined) {
      const gw = line.match(BGS_GRADE_WORD_SEARCH);
      if (gw) gradeLabel = cleanGradeLabel(gw[1]);
    }

    // Subject row — "#<card> <player> [insert] <grade> [autoGrade]".
    if (subjectLineIndex < 0) {
      const m = line.match(BGS_SUBJECT_LINE);
      if (m) {
        cardNumber = m[1].toUpperCase();
        let rest = m[2];
        const trailing = rest.match(BGS_TRAILING_GRADES);
        if (trailing) {
          grade = trailing[1];
          if (trailing[2]) autographGrade = trailing[2];
          rest = rest.slice(0, trailing.index).trim();
        }
        // Scrub a grade word that bled onto the row ("... PRISTINE 10").
        rest = rest.replace(BGS_GRADE_WORD_STRIP, " ").replace(/\s+/g, " ").trim();
        subject = rest;
        subjectLineIndex = i;
      }
    }
  }

  // A second trailing number without an "AUTOGRAPH" marker anywhere isn't an
  // autograph grade — don't invent one.
  if (!hasAutograph) autographGrade = undefined;

  // Variety — insert/parallel prose between the brand row and the subject row
  // ("WAVE", "SIGNATURES", "ROOKIE UPPER ECHELON AUTOS"), with logo tokens
  // stripped. On a dual-graded autograph whose auto grade rides this row
  // ("AUTOGRAPHS BLACKOUT 10"), pull that lone number out as the autograph grade
  // rather than leaving it in the parallel text. Inserts that OCR merged onto
  // the subject row instead ("SUNDAY KINGS") stay in subject — a documented gap.
  const varietyStart = (yearLineIndex >= 0 ? yearLineIndex : 0) + 1;
  const varietyEnd = subjectLineIndex >= 0 ? subjectLineIndex : varietyStart;
  const varietyParts: string[] = [];
  for (let i = varietyStart; i < varietyEnd; i++) {
    const line = clean[i];
    if (BGS_SUBGRADE.test(line) || isDecorativeNoise(line) || isLikelyBarcodeNoise(line) || FILENAME_LIKE.test(line)) continue;
    let cleaned = stripStrayGlyphs(line.replace(BGS_LOGO_STRIP, " ").replace(/\s+/g, " ")).trim();
    if (hasAutograph && autographGrade === undefined) {
      const lone = cleaned.match(BGS_LONE_GRADE);
      if (lone) {
        autographGrade = lone[1];
        cleaned = (cleaned.slice(0, lone.index ?? 0) + " " + cleaned.slice((lone.index ?? 0) + lone[0].length)).replace(/\s+/g, " ").trim();
      }
    }
    if (cleaned) varietyParts.push(cleaned);
  }
  const variety = varietyParts.length > 0 ? varietyParts.join(" ") : undefined;

  const fields: NormalizedFields = {
    certNumber: cert.certNumber,
    grade,
    gradeLabel,
    year: year ?? "",
    brand,
    subject,
    cardNumber,
    variety,
    autographGrade,
  };

  return { fields, confidence: scoreFieldCompleteness(fields) };
}

function isDecorativeNoise(line: string): boolean {
  return /^(.)\1+$/.test(line.replace(/\s+/g, ""));
}

// The PSA barcode often OCRs as a gibberish letter blob — a single spaceless
// token with a long repeated-character run ("HHHHHHL") or all consonants
// ("LKJHGF"). Stricter than isDecorativeNoise (which only catches a token
// that's *entirely* one repeated character); used to keep barcode misreads out
// of variety. Real label words are spaced or carry a vowel, so they're spared.
function isLikelyBarcodeNoise(s: string): boolean {
  if (/\s/.test(s)) return false;
  if (/(.)\1{3,}/.test(s)) return true;
  return s.length >= 5 && /^[A-Za-z]+$/.test(s) && !/[AEIOU]/i.test(s);
}

// Vision occasionally hallucinates a lone punctuation glyph (bullet, middle
// dot, asterisk) as its own text block where nothing is actually printed —
// not a real separator on the label. Strips any word that's made up
// entirely of that kind of symbol, e.g. "TOPPS • #177" -> "TOPPS #177".
const STRAY_SYMBOL_WORD = /^[•·*]+$/;
function stripStrayGlyphs(text: string): string {
  return text
    .split(/\s+/)
    .filter((word) => word.length > 0 && !STRAY_SYMBOL_WORD.test(word))
    .join(" ")
    .trim();
}

const DASH_WITH_SPACING = new RegExp(`\\s*${DASH}\\s*`, "g");

function cleanGradeLabel(s: string): string {
  return s
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(DASH_WITH_SPACING, "-")
    .replace(/\s*\+/g, "+")
    // PSA prints the grade-10 label spaced ("GEM MT"), unlike the hyphenated
    // NM-MT / EX-MT / VG-EX. GRADE_WORD tolerates an OCR'd dash between GEM and
    // MT (see its DASH allowance); canonicalize it back to the printed spacing.
    .replace(/GEM-MT/g, "GEM MT")
    .trim();
}

// Named for what it actually measures — presence of expected fields, not
// correctness of what's in them (a populated-but-wrong field scores the
// same as a correct one). Exported so the Review screen can recompute this
// live from in-progress edits instead of only ever showing the frozen
// value captured at initial OCR time — same formula either way, single
// source of truth.
export function scoreFieldCompleteness(fields: NormalizedFields): number {
  let score = 1;
  if (!fields.certNumber) score -= 0.5;
  // Weighted above other secondary fields: grade drives the card's value, so
  // a blank read here should visibly demote the score, not blend into "fine".
  if (!fields.grade) score -= 0.25;
  if (!fields.gradeLabel) score -= 0.05;
  if (!fields.year) score -= 0.15;
  if (!fields.brand) score -= 0.1;
  if (!fields.subject) score -= 0.1;
  return Math.max(0, Math.min(1, score));
}
