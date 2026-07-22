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
  const lines = linesFromObservations(observations);

  const certIndex = lines.findIndex((l) => CERT_NUMBER.test(l));
  let certNumber = certIndex >= 0 ? lines[certIndex] : "";
  // Row merging can fuse the cert number onto a neighboring line (most often
  // "PSA 47964340" — the "PSA" logo text and the cert number land in the same
  // physical row). Fall back to an embedded match so the boundary below still
  // lands in the right place instead of silently vanishing.
  let certLineIndex = certIndex;
  // Real label text that shared the cert number's row (OCR-fused onto it), once
  // the cert number and the "PSA" logo are stripped off — most often a set-name
  // continuation like "UPDATE" (2018 Topps Chrome Update), printed on its own
  // row left of the cert. It sits on the cert boundary, so nothing downstream
  // would otherwise capture it; folded into variety below.
  let certRowRemainder: string | undefined;
  if (certIndex < 0) {
    const embeddedIndex = lines.findIndex((l) => CERT_NUMBER_EMBEDDED.test(l));
    if (embeddedIndex >= 0) {
      const embeddedLine = lines[embeddedIndex];
      certNumber = embeddedLine.match(CERT_NUMBER_EMBEDDED)![1];
      certLineIndex = embeddedIndex;
      const remainder = stripStrayGlyphs(embeddedLine.replace(certNumber, "").trim());
      // Require a letter so a bare numeric artifact sharing the row (e.g. a
      // "6000" power value) isn't mistaken for label text; drop the "PSA" logo.
      if (
        remainder &&
        /[A-Za-z]/.test(remainder) &&
        !PSA_LITERAL.test(remainder) &&
        !isDecorativeNoise(remainder) &&
        !isLikelyBarcodeNoise(remainder)
      ) {
        certRowRemainder = remainder;
      }
    }
  }
  // Everything from here on that scans for label fields stops at the cert
  // number line. Trailing lines after it are consistently noise in real
  // label reads (repeated subject name, team, position) — but with the
  // whole slab now in frame (not just the label strip), they could just as
  // easily be text from the card's own art. Nothing past this boundary is
  // label content.
  const anchorLimit = certLineIndex >= 0 ? certLineIndex : lines.length;

  const { year, brandCandidate, yearLineIndex } = extractYearAndBrand(lines);
  let brand = brandCandidate;
  let cardNumber: string | undefined;

  const trailingCardNumber = brand.match(TRAILING_CARD_NUMBER);
  if (trailingCardNumber) {
    brand = trailingCardNumber[1].trim();
    cardNumber = trailingCardNumber[2].toUpperCase();
  }

  // Two-column labels can merge the grade label onto the year/brand row
  // instead of the subject row, when its bounding box lands vertically
  // closer to that row during groupIntoRows (e.g. "2024 TOPPS NOW GEM MT")
  // — the mirror image of SUBJECT_TRAILING_GRADE_LABEL below, just landing
  // one row earlier. The grade number that belongs with it typically still
  // lands on the subject row instead (see gradeLabelFromBrand's use below).
  let gradeLabelFromBrand: string | undefined;
  const brandTrailingGrade = brand.match(SUBJECT_TRAILING_GRADE_LABEL);
  if (brandTrailingGrade) {
    brand = brandTrailingGrade[1].trim();
    gradeLabelFromBrand = cleanGradeLabel(brandTrailingGrade[2]);
  }

  // Subject sits on the line right after wherever year/brand actually landed —
  // not always line 1. A stray leading line (e.g. a "PSA" logo detected as its
  // own text block before the year) shifts everything down by one, and this
  // must shift with it or subject/variety pick up the wrong line entirely.
  const subjectIndex = yearLineIndex >= 0 ? yearLineIndex + 1 : 1;
  const contentStart = subjectIndex + 1;
  const rawSubjectLine = lines.length > subjectIndex ? lines[subjectIndex] : "";

  let gradeLabelFromSubject: string | undefined;
  let gradeFromSubject: string | undefined;
  let qualifierFromSubject: string | undefined;
  // Set when the isolated-grade-label branch below promotes the *next* line up
  // as the subject (the grade label sorted onto the row where the subject was
  // expected) — excluded from the variety window later so the promoted text
  // isn't also counted as variety.
  let consumedSubjectLineIndex: number | undefined;
  let subjectText = rawSubjectLine;
  const subjectTrailingGradeWithNumber = rawSubjectLine.match(SUBJECT_TRAILING_GRADE_LABEL_WITH_NUMBER);
  if (subjectTrailingGradeWithNumber) {
    subjectText = subjectTrailingGradeWithNumber[1].trim();
    gradeLabelFromSubject = cleanGradeLabel(subjectTrailingGradeWithNumber[2]);
    gradeFromSubject = subjectTrailingGradeWithNumber[3];
    qualifierFromSubject = subjectTrailingGradeWithNumber[4]?.toUpperCase();
  } else {
    const subjectTrailingGrade = rawSubjectLine.match(SUBJECT_TRAILING_GRADE_LABEL);
    if (subjectTrailingGrade) {
      subjectText = subjectTrailingGrade[1].trim();
      gradeLabelFromSubject = cleanGradeLabel(subjectTrailingGrade[2]);
    } else if (gradeLabelFromBrand) {
      // Grade label already recovered from the year/brand row above — if the
      // subject row ends in a bare grade number with no label of its own
      // (the label and number landed on two different merged rows instead
      // of together), that trailing number is still the grade, not part of
      // the subject, e.g. "SHOHEI OHTANI 10" after "... GEM MT" landed a
      // row earlier.
      const subjectTrailingNumber = rawSubjectLine.match(TRAILING_GRADE_NUMBER);
      if (subjectTrailingNumber) {
        subjectText = subjectTrailingNumber[1].trim();
        gradeFromSubject = subjectTrailingNumber[2];
        qualifierFromSubject = subjectTrailingNumber[3]?.toUpperCase();
      }
    } else if (GRADE_LABEL.test(rawSubjectLine) || GRADE_LABEL_WITH_NUMBER.test(rawSubjectLine)) {
      // The grade label sorted onto the row where the subject was expected,
      // leaving this row with nothing but the label itself — e.g. "GEM MT".
      // Two sub-cases:
      //   (a) The real subject is the *next* line down (the grade label just
      //       jumped one row ahead of it in OCR read order), e.g. "GEM MT"
      //       above "SHOHEI OHTANI 10". Promote that line as the subject,
      //       stripping any trailing grade number that rode along, and mark it
      //       consumed so the variety window doesn't double-count it.
      //   (b) The subject genuinely merged *upward* into the year/brand row
      //       instead (groupIntoRows bounding-box variance between otherwise-
      //       identical photos), leaving no separate subject line at all —
      //       the next line is a bare grade number / card number / cert, not
      //       subject text. Leave subject blank: reporting the grade label as
      //       the subject would be confidently wrong, and a blank brings
      //       confidence down to surface the card for review. Not recovering
      //       it from `brand` — a subject name has no closed vocabulary to
      //       anchor on, so there's no reliable brand/subject split once merged.
      const nextLine = contentStart < anchorLimit ? lines[contentStart] : undefined;
      const looksLikeSubject =
        nextLine !== undefined &&
        /[A-Za-z]/.test(nextLine) &&
        !isDecorativeNoise(nextLine) &&
        !CARD_NUMBER_LINE.test(nextLine) &&
        !PSA_LITERAL.test(nextLine) &&
        !GRADE_LABEL.test(nextLine) &&
        !GRADE_LABEL_WITH_NUMBER.test(nextLine);
      if (looksLikeSubject) {
        const trailingNumber = nextLine!.match(TRAILING_GRADE_NUMBER);
        if (trailingNumber) {
          subjectText = trailingNumber[1].trim();
          gradeFromSubject = trailingNumber[2];
          qualifierFromSubject = trailingNumber[3]?.toUpperCase();
        } else {
          subjectText = nextLine!;
        }
        consumedSubjectLineIndex = contentStart;
      } else {
        subjectText = "";
      }
    }
  }
  const subject = subjectText;

  const gradeLabelIndex = lines.slice(0, anchorLimit).findIndex((l) => GRADE_LABEL.test(l) || GRADE_LABEL_WITH_NUMBER.test(l));
  let gradeLabel: string | undefined;
  let grade = "";
  let qualifiers: string[] | undefined;
  // Set when the branch below consumes a *separate* line as the grade
  // number (as opposed to `combined`, where label and number share one
  // line) — excluded from the variety window later so it isn't
  // double-counted as variety text on top of being the grade. Excluding
  // just this one index, rather than shifting contentStart wholesale, keeps
  // any legitimate variety/card-number text on lines *before* this one
  // (e.g. a standalone "#8" card-number row, or real variety text) still in
  // play — those aren't "consumed" by anything.
  let consumedGradeNumberLineIndex: number | undefined;
  if (gradeLabelIndex >= 0) {
    const line = lines[gradeLabelIndex];
    const combined = line.match(GRADE_LABEL_WITH_NUMBER);
    if (combined) {
      gradeLabel = cleanGradeLabel(combined[1]);
      if (!isAuthenticLabel(gradeLabel)) {
        grade = combined[2];
        if (combined[3]) qualifiers = [combined[3].toUpperCase()];
      }
    } else {
      gradeLabel = cleanGradeLabel(line);
      const nextLine = lines[gradeLabelIndex + 1];
      const nextLineGrade = nextLine?.match(GRADE_NUMBER);
      if (nextLineGrade && !isAuthenticLabel(gradeLabel)) {
        grade = nextLineGrade[1];
        if (nextLineGrade[2]) qualifiers = [nextLineGrade[2].toUpperCase()];
        consumedGradeNumberLineIndex = gradeLabelIndex + 1;
      }
    }
  } else if (gradeLabelFromSubject) {
    // Two-column label: grade label trailed the subject line instead of
    // appearing on its own row. If the grade number rode along too (e.g.
    // "WADE BOGGS NM-MT 8"), it's already captured; otherwise it's recovered
    // below from wherever it trails in the variety window.
    gradeLabel = gradeLabelFromSubject;
    if (gradeFromSubject && !isAuthenticLabel(gradeLabel)) {
      grade = gradeFromSubject;
      if (qualifierFromSubject) qualifiers = [qualifierFromSubject];
    }
  } else if (gradeLabelFromBrand) {
    // Grade label trailed the year/brand line instead — the number that
    // goes with it is recovered from a bare trailing number on the subject
    // line above (see the TRAILING_GRADE_NUMBER check there), if present.
    gradeLabel = gradeLabelFromBrand;
    if (gradeFromSubject && !isAuthenticLabel(gradeLabel)) {
      grade = gradeFromSubject;
      if (qualifierFromSubject) qualifiers = [qualifierFromSubject];
    }
  }

  // The grade label was found on its own line (gradeLabelIndex >= 0), but its
  // number didn't sit directly under it — it rode along on the line promoted
  // up as the subject instead (see the subject row-shift recovery above, e.g.
  // "GEM MT" over "SHOHEI OHTANI 10"). That promoted line is excluded from the
  // variety window, so recover its trailing grade number here or it's lost.
  if (!grade && gradeFromSubject && gradeLabel && !isAuthenticLabel(gradeLabel)) {
    grade = gradeFromSubject;
    if (qualifierFromSubject) qualifiers = [qualifierFromSubject];
  }

  if (!cardNumber) {
    const cardNumberLine = lines.slice(contentStart, anchorLimit).find((l) => CARD_NUMBER_LINE.test(l));
    if (cardNumberLine) {
      cardNumber = cardNumberLine.match(CARD_NUMBER_LINE)![1].toUpperCase();
    }
  }

  // No internal anchor (card number / "PSA" / grade label line) between
  // subject and the cert boundary just means the label didn't have one —
  // the cert boundary itself is still a trustworthy end for the variety
  // window, so fall back to it rather than skipping variety/grade-number
  // recovery entirely.
  const anchorIndex = findAnchorIndex(lines, contentStart, anchorLimit);
  const varietyWindowEnd = anchorIndex >= 0 ? anchorIndex : anchorLimit;
  let variety: string | undefined;
  if (varietyWindowEnd > contentStart) {
    const varietyLines = lines
      .slice(contentStart, varietyWindowEnd)
      .filter(
        (l, i) =>
          !isDecorativeNoise(l) &&
          !isLikelyBarcodeNoise(l) &&
          contentStart + i !== consumedGradeNumberLineIndex &&
          contentStart + i !== consumedSubjectLineIndex
      );

    if (!grade && !isAuthenticLabel(gradeLabel) && varietyLines.length > 0) {
      const lastIndex = varietyLines.length - 1;
      const lastLine = varietyLines[lastIndex];
      const bareGrade = lastLine.match(GRADE_NUMBER);
      if (bareGrade) {
        // The grade number landed on its own row with no variety text next to
        // it — without this, it falls through to the variety join below and
        // gets misread as the variety while grade stays blank.
        grade = bareGrade[1];
        if (bareGrade[2]) qualifiers = [bareGrade[2].toUpperCase()];
        varietyLines.pop();
      } else {
        const trailingGradeNumber = lastLine.match(TRAILING_GRADE_NUMBER);
        if (trailingGradeNumber) {
          grade = trailingGradeNumber[2];
          if (trailingGradeNumber[3]) qualifiers = [trailingGradeNumber[3].toUpperCase()];
          varietyLines[lastIndex] = trailingGradeNumber[1].trim();
        }
      }
    }

    if (varietyLines.length > 0) {
      variety = varietyLines.join(" ");
    }
  }

  // Text that shared the cert row (e.g. a "UPDATE" set continuation) is label
  // content too — append it so it isn't lost to the cert boundary. Appended
  // rather than prepended since any variety-window text is the more specific
  // parallel/insert name.
  if (certRowRemainder) {
    variety = variety ? `${variety} ${certRowRemainder}` : certRowRemainder;
  }

  // Qualifiers ride along with the grade on the label itself ("6(MC)"), so
  // the displayed grade includes them too — qualifiers stays populated
  // alongside it as structured data for anything that wants just the code.
  const gradeWithQualifiers = qualifiers && qualifiers.length > 0 ? `${grade} (${qualifiers.join(", ")})` : grade;

  const fields: NormalizedFields = {
    certNumber,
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

function extractYearAndBrand(lines: string[]): { year?: string; brandCandidate: string; yearLineIndex: number } {
  const first = lines[0] ?? "";
  const leadMatch = first.match(YEAR_LEAD);
  if (leadMatch) {
    return { year: leadMatch[1], brandCandidate: stripStrayGlyphs(leadMatch[2]), yearLineIndex: 0 };
  }

  // Primary path failed (line 0 isn't "year ...") — scan for a line that
  // merely contains a year anywhere, e.g. a leading logo/branding line pushed
  // the real year+brand line down. Still take the rest of that same line as
  // the brand candidate, same as the primary path does.
  for (let i = 0; i < lines.length; i++) {
    const bareMatch = lines[i].match(BARE_YEAR);
    if (bareMatch) {
      const remainder = lines[i].slice((bareMatch.index ?? 0) + bareMatch[0].length).trim();
      return { year: bareMatch[1], brandCandidate: stripStrayGlyphs(remainder), yearLineIndex: i };
    }
  }

  return { year: undefined, brandCandidate: "", yearLineIndex: -1 };
}

function findAnchorIndex(lines: string[], fromIndex: number, limit: number): number {
  for (let i = fromIndex; i < limit; i++) {
    const line = lines[i];
    if (CARD_NUMBER_LINE.test(line) || PSA_LITERAL.test(line) || GRADE_LABEL.test(line) || GRADE_LABEL_WITH_NUMBER.test(line)) {
      return i;
    }
  }
  return -1;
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
