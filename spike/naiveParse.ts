// Best-effort regex extraction for the three fields regular enough to guess at
// without era-aware layout knowledge (cert number, year, grade). This is NOT
// the normalization engine — brand/subject/variety parsing is deliberately
// left out here and scored instead by raw-text containment (see scoring.ts),
// because Phase 0 is measuring OCR read quality, not parser quality.

export interface NaiveParsed {
  certNumber?: string;
  year?: string;
  grade?: string;
}

const GRADE_WORDS =
  /\b(GEM\s*MT|MINT|NM-?MT|EX-?MT|VG-?EX|EX|VG|GOOD|FR|PR|AUTHENTIC)\s*(\d{1,2}(\.\d)?)?\b/i;
const PSA_GRADE = /\bPSA\s*(\d{1,2}(\.\d)?)\b/i;
const YEAR = /\b(19|20)\d{2}(-\d{2,4})?\b/;
const CERT_NUMBER = /^\d{6,10}$/;

export function naiveParse(lines: string[]): NaiveParsed {
  const joined = lines.join("\n");

  const certNumber = lines.map((l) => l.trim()).find((l) => CERT_NUMBER.test(l));
  const yearMatch = joined.match(YEAR);
  const gradeMatch = joined.match(GRADE_WORDS) ?? joined.match(PSA_GRADE);

  return {
    certNumber,
    year: yearMatch ? yearMatch[0] : undefined,
    grade: gradeMatch ? gradeMatch[0].trim() : undefined,
  };
}
