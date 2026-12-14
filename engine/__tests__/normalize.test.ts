import { groupIntoRows, normalizePsaLabel, NormalizedFields } from "../normalize";
import { realLabelFixtures, syntheticColumn } from "../__fixtures__/realLabelSamples";
import { TextObservation } from "../types";

const results = realLabelFixtures.map((fixture) => ({
  fixture,
  result: normalizePsaLabel(fixture.observations),
}));

function looseEquals(a: string, b: string): boolean {
  const clean = (s: string) => s.toLowerCase().replace(/[.\s-]+/g, " ").trim();
  return clean(a) === clean(b);
}

function accuracy(
  field: keyof NormalizedFields,
  compare: (actual: string, expected: string) => boolean = (a, b) => a === b
) {
  const relevant = results.filter((r) => r.fixture.expected[field as keyof typeof r.fixture.expected] !== undefined);
  const correct = relevant.filter((r) => {
    const expected = String(r.fixture.expected[field as keyof typeof r.fixture.expected]);
    const actual = String(r.result.fields[field] ?? "");
    return compare(actual, expected);
  });
  return { correct: correct.length, total: relevant.length };
}

describe("normalizePsaLabel — real label regression suite", () => {
  it("never throws and always returns required string fields", () => {
    for (const { result } of results) {
      expect(typeof result.fields.certNumber).toBe("string");
      expect(typeof result.fields.grade).toBe("string");
      expect(typeof result.fields.year).toBe("string");
      expect(typeof result.fields.brand).toBe("string");
      expect(typeof result.fields.subject).toBe("string");
      expect(result.confidence).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("reads certNumber on at least 24/25", () => {
    const { correct, total } = accuracy("certNumber");
    expect(total).toBe(25);
    expect(correct).toBeGreaterThanOrEqual(24);
  });

  it("reads year on at least 24/25", () => {
    const { correct, total } = accuracy("year");
    expect(correct).toBeGreaterThanOrEqual(24);
    expect(total).toBe(25);
  });

  it("reads grade on at least 23/25", () => {
    const { correct, total } = accuracy("grade");
    expect(correct).toBeGreaterThanOrEqual(23);
    expect(total).toBe(25);
  });

  it("reads gradeLabel on at least 23/25", () => {
    const { correct, total } = accuracy("gradeLabel", looseEquals);
    expect(correct).toBeGreaterThanOrEqual(23);
    expect(total).toBe(25);
  });

  it("reads brand on at least 23/25 (loose casing/spacing match)", () => {
    const { correct, total } = accuracy("brand", looseEquals);
    expect(correct).toBeGreaterThanOrEqual(23);
    expect(total).toBe(25);
  });

  it("reads subject on at least 24/25 (loose casing/spacing match)", () => {
    const { correct, total } = accuracy("subject", looseEquals);
    expect(correct).toBeGreaterThanOrEqual(24);
    expect(total).toBe(25);
  });

  it("reads cardNumber on at least 22/24", () => {
    const { correct, total } = accuracy("cardNumber", looseEquals);
    expect(correct).toBeGreaterThanOrEqual(22);
    expect(total).toBe(24);
  });

  it("reads variety on at least 11/15 (loose match; two documented gaps)", () => {
    const { correct, total } = accuracy("variety", looseEquals);
    expect(total).toBe(15);
    expect(correct).toBeGreaterThanOrEqual(11);
  });

  it("resolves the two-column live-capture case correctly on every field", () => {
    const twoColumn = results.find((r) => r.fixture.id === "2019-panini-revolution-cny-emerald-cam-reddish-two-column-live-capture");
    expect(twoColumn).toBeDefined();
    expect(twoColumn!.result.fields.certNumber).toBe("47964340");
    expect(twoColumn!.result.fields.grade).toBe("10");
    expect(twoColumn!.result.fields.gradeLabel).toBe("GEM MT");
    expect(twoColumn!.result.fields.year).toBe("2019");
    expect(twoColumn!.result.fields.subject).toBe("CAM REDDISH");
    expect(twoColumn!.result.fields.cardNumber).toBe("109");
  });

  it("flags the known-bad sample (garbled OCR) with low confidence", () => {
    const bad = results.find((r) => r.fixture.id === "2020-panini-select-neon-purple-pulsar-anthony-edwards");
    expect(bad).toBeDefined();
    expect(bad!.result.confidence).toBeLessThan(0.5);
  });

  it("gives clean, fully-read samples high confidence", () => {
    const good = results.find((r) => r.fixture.id === "1983-fleer-wade-boggs");
    expect(good).toBeDefined();
    expect(good!.result.confidence).toBeGreaterThanOrEqual(0.9);
  });
});

describe("normalizePsaLabel — cert-number boundary", () => {
  // With the whole slab (not just the label strip) in frame, OCR can pick up
  // text from the card's own art below the label. None of that text is ever
  // legitimate label content — it's simulated here as lines appearing after
  // the cert number, which real labels never have. Confirms gradeLabel and
  // the cardNumber fallback both stay bounded to before the cert number,
  // rather than picking up trailing noise that happens to pattern-match.
  it("does not pick up a grade-label-shaped line that appears after the cert number", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "04069209", "MINT", "FLEER", "Wade Boggs"]));
    expect(result.fields.gradeLabel).toBeUndefined();
    expect(result.fields.grade).toBe("");
    expect(result.fields.certNumber).toBe("04069209");
  });

  it("does not pick up a card-number-shaped line that appears after the cert number", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "04069209", "#999", "FLEER", "Wade Boggs"]));
    expect(result.fields.cardNumber).toBeUndefined();
    expect(result.fields.certNumber).toBe("04069209");
  });

  it("still finds a real grade label and card number when they legitimately appear before the cert number", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "04069209", "MINT", "#999"]));
    expect(result.fields.gradeLabel).toBe("NM-MT");
    expect(result.fields.grade).toBe("8");
    expect(result.fields.cardNumber).toBe("179");
  });
});

describe("normalizePsaLabel — merged PSA/cert-number row", () => {
  // Vision sometimes fuses the "PSA" logo text and the cert number into one
  // row ("PSA 04069209") instead of two. The exact-match cert search misses
  // this, which previously also collapsed the anchor boundary and silently
  // dropped variety/grade-number recovery — see CERT_NUMBER_EMBEDDED and the
  // anchorLimit fallback in normalize.ts.
  it("recovers cert number from an embedded match when merged with the PSA logo text", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "PSA 04069209", "FLEER", "Wade Boggs", "THIRD BASE"])
    );
    expect(result.fields.certNumber).toBe("04069209");
  });

  it("still recovers variety and a trailing grade number when the merged PSA/cert row is the only boundary available", () => {
    const result = normalizePsaLabel(syntheticColumn(["1989 FLEER", "BILL RIPKEN", "BLACK BOX OVER ERROR 10", "PSA 12345678"]));
    expect(result.fields.certNumber).toBe("12345678");
    expect(result.fields.grade).toBe("10");
    expect(result.fields.variety).toBe("BLACK BOX OVER ERROR");
  });
});

describe("normalizePsaLabel — subject/grade-label/grade-number all merged onto one row", () => {
  // Older, narrower label layouts can merge subject, grade label, *and* grade
  // number into a single row ("WADE BOGGS NM-MT 8") — SUBJECT_TRAILING_GRADE_LABEL
  // alone only strips the label, leaving the trailing number stuck onto the
  // subject and grade silently blank. See
  // SUBJECT_TRAILING_GRADE_LABEL_WITH_NUMBER in normalize.ts.
  it("splits subject, grade label, and grade number out of one merged row", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER #179", "WADE BOGGS NM-MT 8", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"]));
    expect(result.fields.subject).toBe("WADE BOGGS");
    expect(result.fields.gradeLabel).toBe("NM-MT");
    expect(result.fields.grade).toBe("8");
    expect(result.fields.certNumber).toBe("04069209");
    expect(result.fields.cardNumber).toBe("179");
    expect(result.fields.variety).toBeUndefined();
  });
});

describe("normalizePsaLabel — grade number without variety text", () => {
  // When there's no variety on the label, the grade number can still land
  // alone in the variety window (e.g. a two-column label whose grade number
  // cell has no left-column text on its row). TRAILING_GRADE_NUMBER only
  // matches a number trailing *other* text, so a bare "10" fell through
  // untouched and was misread as the variety instead of the grade.
  it("assigns a lone grade-number line to grade, not variety", () => {
    const result = normalizePsaLabel(syntheticColumn(["2019 PANINI REVOLUTION", "CAM REDDISH GEM MT", "10", "PSA 47964340"]));
    expect(result.fields.grade).toBe("10");
    expect(result.fields.variety).toBeUndefined();
  });

  it("still recovers a grade number merged with real variety text", () => {
    const result = normalizePsaLabel(syntheticColumn(["2019 PANINI REVOLUTION", "CAM REDDISH GEM MT", "CHINESE NEW YEAR - EMERALD 10", "PSA 47964340"]));
    expect(result.fields.grade).toBe("10");
    expect(result.fields.variety).toBe("CHINESE NEW YEAR - EMERALD");
  });
});

describe("normalizePsaLabel — Authentic labels never get a guessed numeric grade", () => {
  // "Authentic" is PSA's no-numeric-grade designation. A trailing number near
  // it is something else on the label — most often a print-run suffix like
  // "/25" with the slash dropped by OCR — never a grade. Previously the
  // variety-window fallback couldn't tell the difference and assigned it to
  // grade anyway.
  it("does not assign a print-run-shaped trailing number to grade on an Authentic label", () => {
    const result = normalizePsaLabel(syntheticColumn(["2021 TOPPS CHROME", "MIKE TROUT", "GOLD REFRACTOR", "25", "AUTHENTIC", "12345678"]));
    expect(result.fields.gradeLabel).toBe("AUTHENTIC");
    expect(result.fields.grade).toBe("");
    expect(result.fields.certNumber).toBe("12345678");
    expect(result.fields.variety).toBe("GOLD REFRACTOR 25");
  });
});

describe("normalizePsaLabel — grading qualifiers", () => {
  // Qualifier codes (e.g. "OC" for off-center) can ride along with the grade
  // number wherever it appears — merged with the grade label, on their own
  // trailing row, or merged with variety text.
  it("extracts a qualifier merged onto the grade label + number row", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT 8 OC", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"])
    );
    expect(result.fields.grade).toBe("8 (OC)");
    expect(result.fields.gradeLabel).toBe("NM-MT");
    expect(result.fields.qualifiers).toEqual(["OC"]);
  });

  it("extracts a qualifier merged onto a grade number that trails the grade label on its own row", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8 OC", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"])
    );
    expect(result.fields.grade).toBe("8 (OC)");
    expect(result.fields.qualifiers).toEqual(["OC"]);
  });

  // Real device capture (1968 Topps Rookie Stars #177): PSA wrote the
  // qualifier parenthesized with no space at all ("6(MC)"), merged onto the
  // variety row ("J.KOOSMAN/N.RYAN 6(MC)") — the space-only pattern above
  // missed this shape entirely, leaving grade blank and "6(mc)" stuck in variety.
  it("extracts a parenthesized, no-space qualifier merged onto variety text", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["1968 TOPPS #177", "METS ROOKIES EX-MT", "J.KOOSMAN/N.RYAN 6(MC)", "71346317"])
    );
    expect(result.fields.grade).toBe("6 (MC)");
    expect(result.fields.gradeLabel).toBe("EX-MT");
    expect(result.fields.qualifiers).toEqual(["MC"]);
    expect(result.fields.certNumber).toBe("71346317");
    expect(result.fields.variety).toBe("J.KOOSMAN/N.RYAN");
  });

  it("extracts a qualifier merged onto the subject/grade-label/grade-number row", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER #179", "WADE BOGGS NM-MT 8 OC", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"]));
    expect(result.fields.grade).toBe("8 (OC)");
    expect(result.fields.qualifiers).toEqual(["OC"]);
  });

  it("extracts a qualifier merged onto a grade number that trails variety text", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["2019 PANINI REVOLUTION", "CAM REDDISH GEM MT", "CHINESE NEW YEAR - EMERALD 10 OC", "PSA 47964340"])
    );
    expect(result.fields.grade).toBe("10 (OC)");
    expect(result.fields.qualifiers).toEqual(["OC"]);
    expect(result.fields.variety).toBe("CHINESE NEW YEAR - EMERALD");
  });

  it("leaves qualifiers undefined and grade unaffected when no qualifier code is present", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"]));
    expect(result.fields.grade).toBe("8");
    expect(result.fields.qualifiers).toBeUndefined();
  });
});

describe("normalizePsaLabel — half-point-plus grade labels", () => {
  // Real device capture (2002 Pokemon Neo Destiny Shining Kabutops #108,
  // 1st Edition): PSA's grade label itself carries a trailing "+" for a
  // half-point-plus grade ("NM-MT+", paired with grade "8.5"). GRADE_WORD
  // previously had no allowance for the "+", so "NM-MT+" failed to match at
  // all — grade label came back blank, and since the grade-label line also
  // anchors the variety window, grade ("8.5" on the next line) was lost too.
  it("reads a grade label with a trailing + and the half-point grade on the next line", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["2002 POKEMON NEO DESTINY #108", "SHINING KABUTOPS", "1ST EDITION", "NM-MT+", "8.5", "155287399"])
    );
    expect(result.fields.gradeLabel).toBe("NM-MT+");
    expect(result.fields.grade).toBe("8.5");
    expect(result.fields.certNumber).toBe("155287399");
    expect(result.fields.cardNumber).toBe("108");
    expect(result.fields.variety).toBe("1ST EDITION");
  });

  it("still reads a plain grade label with no trailing +", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "04069209"]));
    expect(result.fields.gradeLabel).toBe("NM-MT");
    expect(result.fields.grade).toBe("8");
  });

  // PSA's full half-point-plus scale — every whole-grade label from GOOD
  // through NM-MT has a "+" counterpart one half-point up, except "NM"
  // (Near Mint, grade 7) which wasn't recognized as a grade word at all
  // on its own before this fix (only the compound "NM-MT" was).
  it.each([
    ["NM-MT+", "8.5"],
    ["NM+", "7.5"],
    ["NM", "7"],
    ["EX-MT+", "6.5"],
    ["EX+", "5.5"],
    ["VG-EX+", "4.5"],
    ["VG+", "3.5"],
    ["GOOD+", "2.5"],
    ["FR", "1.5"],
  ])("reads grade label %s with grade %s", (label: string, grade: string) => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", label, grade, "04069209"]));
    expect(result.fields.gradeLabel).toBe(label);
    expect(result.fields.grade).toBe(grade);
  });

  // Real device captures: the grade label merged onto the subject line
  // (two-column layout) with a *space* before the trailing "+" ("NM +",
  // "EX – MT +") — GRADE_WORD's "+" previously had to be immediately
  // adjacent with no space, so it silently failed to match at all, dumping
  // the whole "SUBJECT GRADE_LABEL +" line into subject with gradeLabel
  // left blank. The Gil Hodges card also has an en dash ("–") between EX
  // and MT rather than a plain hyphen.
  it("reads a grade label merged onto the subject line with a space before the trailing +", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["PSA", "1969 TOPPS #10", "JIM DUNAWAY NM +", "7.5", "25175543", "DUNAWAY", "BUFF. BILLS • DEFENSIVE TACKLE"])
    );
    expect(result.fields.subject).toBe("JIM DUNAWAY");
    expect(result.fields.gradeLabel).toBe("NM+");
    expect(result.fields.grade).toBe("7.5");
    expect(result.fields.certNumber).toBe("25175543");
  });

  it("reads a grade label with an en dash and a space before the trailing +", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["PSA", "1949 BOWMAN #100", "GIL HODGES EX – MT +", "6.5", "18427797", "B", "STEEL CITY II", "COLLECTIBLES"])
    );
    expect(result.fields.subject).toBe("GIL HODGES");
    expect(result.fields.gradeLabel).toBe("EX-MT+");
    expect(result.fields.grade).toBe("6.5");
    expect(result.fields.certNumber).toBe("18427797");
  });
});

describe("normalizePsaLabel — grade digit missing from OCR", () => {
  // Real device capture (1999 Pokemon Game Charizard-Holo Shadowless, PSA PR 1,
  // cert 48258539). Raw OCR of this slab:
  //   "1999 POKEMON GAME #4" / "CHARIZARD — HOLO PR" / "SHADOWLESS" / "48258539"
  // The big "1" in the grade box never registered — the grade digit is simply
  // absent from the text, so grade came back blank (flagged required on the
  // review screen) while "PR" (merged onto the subject row) read fine. Since a
  // PSA label word deterministically encodes its grade, derive the number: PR = 1.
  it("derives the grade from the label when the digit never OCR'd (Charizard PR 1)", () => {
    const result = normalizePsaLabel(
      syntheticColumn([
        "ack Nfl Guard Yugioh Mtg",
        "1999 POKEMON GAME #4",
        "CHARIZARD — HOLO PR",
        "SHADOWLESS",
        "48258539",
        "STAGE 2 Evolves from Chormeleon",
      ])
    );
    expect(result.fields.gradeLabel).toBe("PR");
    expect(result.fields.grade).toBe("1");
    expect(result.fields.certNumber).toBe("48258539");
    expect(result.fields.cardNumber).toBe("4");
    expect(result.fields.subject).toBe("CHARIZARD — HOLO"); // em dash preserved from OCR
    expect(result.fields.variety).toBe("SHADOWLESS");
  });

  // Also handles the layout where the digit did OCR but banded above the label.
  it("claims a bare grade number sitting above the grade label", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["1999 POKEMON GAME", "CHARIZARD - HOLO", "SHADOWLESS", "#4", "1", "PR", "48258539"])
    );
    expect(result.fields.grade).toBe("1");
    expect(result.fields.gradeLabel).toBe("PR");
    expect(result.fields.variety).toBe("SHADOWLESS");
  });

  // The PSA scale is a complete label→grade map — each label word, and its "+"
  // half-step, encodes exactly one grade. Derivation covers the whole scale.
  it.each([
    ["GEM MT", "10"],
    ["MINT", "9"],
    ["NM-MT", "8"],
    ["NM", "7"],
    ["EX-MT", "6"],
    ["EX", "5"],
    ["VG-EX", "4"],
    ["VG", "3"],
    ["GOOD", "2"],
    ["FR", "1.5"],
    ["PR", "1"],
    ["NM-MT+", "8.5"],
    ["VG+", "3.5"],
  ])("derives grade %s from label when the digit is absent", (label, grade) => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", `WADE BOGGS ${label}`, "#179", "04069209"]));
    expect(result.fields.gradeLabel).toBe(label);
    expect(result.fields.grade).toBe(grade);
  });

  // Authentic has no numeric grade, so derivation must never invent one.
  it("does not derive a grade for an Authentic label", () => {
    const result = normalizePsaLabel(syntheticColumn(["2000 BOWMAN", "SOME PLAYER AUTHENTIC", "#12", "99887766"]));
    expect(result.fields.gradeLabel).toBe("AUTHENTIC");
    expect(result.fields.grade).toBe("");
  });

  // Guard against stealing a digit: when the real number is present (below the
  // label), it's read as-is, never overridden by derivation.
  it("still reads the printed grade from below the label when it's there", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "04069209"]));
    expect(result.fields.grade).toBe("8");
    expect(result.fields.gradeLabel).toBe("NM-MT");
  });
});

describe("normalizePsaLabel — stray OCR glyphs in brand", () => {
  // Vision occasionally hallucinates a lone bullet/middle-dot as its own text
  // block where nothing is actually printed on the label — not a real
  // separator. Confirmed on a real capture: "1968 TOPPS #177" read back as
  // "1968 TOPPS • #177" with no dot on the physical card.
  it("strips a stray bullet between brand and card number", () => {
    const result = normalizePsaLabel(syntheticColumn(["1968 TOPPS • #177", "METS ROOKIES", "71346317"]));
    expect(result.fields.brand).toBe("TOPPS");
    expect(result.fields.cardNumber).toBe("177");
  });
});

describe("normalizePsaLabel — '#' misread as '/' or '//'", () => {
  // Confirmed on real captures: a printed "#001" came back from OCR as
  // "//001" on one card and "/001" (single slash) on another. All three
  // card-number patterns previously anchored on a literal "#" with no
  // fallback, so the card number was silently lost and the "/"-prefixed text
  // was left stuck as garbage on brand instead.
  it("still recovers a trailing card number when '#' was read as '//'", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP //001", "LUFFY & ACE GEM MT", "10", "162860883"]));
    expect(result.fields.brand).toBe("ONE PIECE ST30 JP");
    expect(result.fields.cardNumber).toBe("001");
  });

  it("still recovers a trailing card number when '#' was read as a single '/'", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP /001", "LUFFY & ACE GEM MT", "10", "162860885"]));
    expect(result.fields.brand).toBe("ONE PIECE ST30 JP");
    expect(result.fields.cardNumber).toBe("001");
  });

  it("still recovers a standalone card-number line when '#' was read as '//'", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "//179", "NM-MT", "8", "04069209"]));
    expect(result.fields.cardNumber).toBe("179");
  });

  it("still recovers a standalone card-number line when '#' was read as a single '/'", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "/179", "NM-MT", "8", "04069209"]));
    expect(result.fields.cardNumber).toBe("179");
  });

  it("does not treat a directly-attached slash inside brand text as a card-number delimiter", () => {
    const result = normalizePsaLabel(syntheticColumn(["2024 BOWMAN CHROME M/B", "YOSHINOBU YAMAMOTO", "#73", "GEM MT", "10", "149004725"]));
    expect(result.fields.brand).toBe("BOWMAN CHROME M/B");
    expect(result.fields.cardNumber).toBe("73");
  });
});

describe("normalizePsaLabel — subject row merged onto brand row, grade label isolated", () => {
  // Real beta-tester capture — see the matching fixture
  // "2026-one-piece-st30-luffy-ace-subject-merged-onto-brand-row" in
  // realLabelSamples.ts for the full real-world context (three near-identical
  // photos of the same card read fine; this one's row grouping differed).
  it("leaves subject blank rather than reporting the grade label as the subject", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP LUFFY & ACE #001", "GEM MT", "10", "162860882"]));
    expect(result.fields.subject).toBe("");
    expect(result.fields.gradeLabel).toBe("GEM MT");
    expect(result.fields.grade).toBe("10");
    expect(result.fields.cardNumber).toBe("001");
  });

  it("does not double-count the grade-number line into variety", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP LUFFY & ACE #001", "GEM MT", "10", "162860882"]));
    expect(result.fields.variety).toBeUndefined();
  });
});

describe("normalizePsaLabel — anchor model consumes anchors wherever they merged", () => {
  // v2: field roles are assigned from prose left after self-identifying anchors
  // (year / card# / grade label+number / PSA) are stripped in place — so an
  // anchor OCR merged onto a *neighbouring* row no longer displaces that row's
  // real content. This layout (grade label AND number both merged onto the
  // year/brand row, with a clean subject below) had no dedicated branch before.
  it("recovers brand, subject, and grade when grade label+number merged onto the brand row", () => {
    const result = normalizePsaLabel(syntheticColumn(["2024 TOPPS NOW GEM MT 10", "SHOHEI OHTANI", "#FMEN", "149004725"]));
    expect(result.fields.brand).toBe("TOPPS NOW");
    expect(result.fields.subject).toBe("SHOHEI OHTANI");
    expect(result.fields.grade).toBe("10");
    expect(result.fields.gradeLabel).toBe("GEM MT");
    expect(result.fields.cardNumber).toBe("FMEN");
    expect(result.fields.certNumber).toBe("149004725");
  });
});

describe("groupIntoRows", () => {
  it("keeps single-column observations in their own row, in top-to-bottom order", () => {
    const observations = syntheticColumn(["A", "B", "C"]);
    const rows = groupIntoRows(observations);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.map((o) => o.text))).toEqual([["A"], ["B"], ["C"]]);
  });

  it("groups two observations on the same visual row and sorts them left to right", () => {
    const observations: TextObservation[] = [
      { text: "RIGHT", confidence: 1, boundingBox: { x: 0.7, y: 0.1, width: 0.2, height: 0.04 } },
      { text: "LEFT", confidence: 1, boundingBox: { x: 0.05, y: 0.1, width: 0.2, height: 0.04 } },
    ];
    const rows = groupIntoRows(observations);
    expect(rows).toHaveLength(1);
    expect(rows[0].map((o) => o.text)).toEqual(["LEFT", "RIGHT"]);
  });

  it("separates two rows that are vertically far apart even if they'd overlap in X", () => {
    const observations: TextObservation[] = [
      { text: "TOP", confidence: 1, boundingBox: { x: 0.1, y: 0.1, width: 0.3, height: 0.04 } },
      { text: "BOTTOM", confidence: 1, boundingBox: { x: 0.1, y: 0.5, width: 0.3, height: 0.04 } },
    ];
    const rows = groupIntoRows(observations);
    expect(rows.map((row) => row.map((o) => o.text))).toEqual([["TOP"], ["BOTTOM"]]);
  });
});

describe("normalizePsaLabel — grade label sorted onto the subject row (v1 Fix A)", () => {
  // Real beta-tester capture (2018 Topps Chrome Update, Shohei Ohtani, cert
  // 141108501). Raw OCR read correctly, but the grade label "GEM MT" sorted
  // one row above the subject, landing where subjectIndex (= yearLineIndex + 1)
  // expects the subject. The parser blanked the subject and the real name
  // ("SHOHEI OHTANI 10") fell into the variety window, splitting into grade 10
  // + variety "Shohei Ohtani". Now the next line is promoted to the subject
  // (its trailing grade number stripped off) instead.
  it("promotes the next line to subject when the grade label lands on the subject row", () => {
    const result = normalizePsaLabel(
      syntheticColumn([
        "2018 TOPPS CHROME #HMT1",
        "GEM MT",
        "SHOHEI OHTANI 10",
        "UPDATE 141108501",
        "900",
        "SHOHEI OHTANE",
        "ANGELS® P/DH",
      ])
    );
    expect(result.fields.subject).toBe("SHOHEI OHTANI");
    expect(result.fields.grade).toBe("10");
    expect(result.fields.gradeLabel).toBe("GEM MT");
    expect(result.fields.certNumber).toBe("141108501");
    expect(result.fields.cardNumber).toBe("HMT1");
    // "UPDATE" (2018 Topps Chrome Update) was OCR-fused onto the cert row and
    // is recovered into variety — see the cert-row-remainder describe below.
    expect(result.fields.variety).toBe("UPDATE");
  });

  // Discriminator guard: when the line after the isolated grade label is a bare
  // grade number (not real subject text), there is no separate subject line to
  // promote — the subject genuinely merged up into the brand row. Leave it
  // blank (this is the One Piece case; see the existing merged-onto-brand-row
  // describe). Kept here to lock the two cases apart.
  it("does NOT promote a bare grade-number line, leaving subject blank", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP LUFFY & ACE #001", "GEM MT", "10", "162860882"]));
    expect(result.fields.subject).toBe("");
    expect(result.fields.grade).toBe("10");
    expect(result.fields.variety).toBeUndefined();
  });
});

describe("normalizePsaLabel — GEM MT grade label with an OCR'd hyphen (v1 Fix B)", () => {
  // PSA prints the grade-10 label spaced ("GEM MT"), but OCR sometimes renders
  // a hyphen between the words like the genuinely-hyphenated NM-MT/EX-MT.
  // GRADE_WORD previously allowed the dash on every compound label except GEM,
  // so a hyphen there matched nothing and the grade (10, next line) was lost
  // along with the label. Asserts the canonical spaced label is emitted.
  it("reads a hyphenated GEM-MT as label 'GEM MT' and keeps the grade", () => {
    const result = normalizePsaLabel(syntheticColumn(["2019 TOPPS", "MIKE TROUT", "#100", "GEM-MT", "10", "46286211"]));
    expect(result.fields.gradeLabel).toBe("GEM MT");
    expect(result.fields.grade).toBe("10");
  });
});

describe("normalizePsaLabel — short / vintage cert numbers (v1 Fix D)", () => {
  // Older, unpadded PSA certs can be shorter than the modern 8+ digit format.
  // A bare 5-digit cert was previously dropped (and with it the anchor boundary
  // downstream). 4-digit is intentionally still rejected to avoid colliding
  // with card-art numbers.
  it("recovers a standalone 5-digit cert number", () => {
    const result = normalizePsaLabel(syntheticColumn(["1952 TOPPS", "MICKEY MANTLE", "#311", "GOOD", "2", "12345"]));
    expect(result.fields.certNumber).toBe("12345");
  });

  it("does not mistake a 4-digit card-art number for the cert", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP #001", "LUFFY & ACE GEM MT", "10", "162860882", "6000", "3000"]));
    expect(result.fields.certNumber).toBe("162860882");
  });
});

describe("normalizePsaLabel — Authentic sub-designations (v1 Fix E)", () => {
  // "Authentic Altered" / "Authentic Trimmed" are recognized as grade labels
  // (previously only bare "AUTHENTIC" matched, so the label was lost), and
  // still carry no numeric grade — the isAuthenticLabel guard matches on the
  // "AUTHENTIC" prefix, not exact equality.
  it("reads 'AUTHENTIC ALTERED' as the grade label with no numeric grade", () => {
    const result = normalizePsaLabel(syntheticColumn(["1986 FLEER", "MICHAEL JORDAN", "#57", "AUTHENTIC ALTERED", "44625871"]));
    expect(result.fields.gradeLabel).toBe("AUTHENTIC ALTERED");
    expect(result.fields.grade).toBe("");
    expect(result.fields.certNumber).toBe("44625871");
  });
});

describe("normalizePsaLabel — label text fused onto the cert row", () => {
  // Real beta capture (2018 Topps Chrome Update, Shohei): the "UPDATE" set
  // continuation is printed on its own row left of the cert number, and OCR
  // fused them into one line ("UPDATE 141108501"). It sits on the cert
  // boundary, so it's recovered into variety rather than dropped.
  it("recovers a non-PSA set continuation sharing the cert row into variety", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["2018 TOPPS CHROME #HMT1", "GEM MT", "SHOHEI OHTANI 10", "UPDATE 141108501"])
    );
    expect(result.fields.certNumber).toBe("141108501");
    expect(result.fields.variety).toBe("UPDATE");
  });

  it("does not turn the 'PSA' logo sharing the cert row into variety", () => {
    const result = normalizePsaLabel(syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "PSA 04069209"]));
    expect(result.fields.certNumber).toBe("04069209");
    expect(result.fields.variety).toBeUndefined();
  });

  it("does not turn a bare numeric artifact sharing the cert row into variety", () => {
    const result = normalizePsaLabel(syntheticColumn(["2026 ONE PIECE ST30 JP #001", "LUFFY & ACE GEM MT", "10", "6000 162860882"]));
    expect(result.fields.certNumber).toBe("162860882");
    expect(result.fields.variety).toBeUndefined();
  });

  // Real capture (1960 Hemmets Journal, Cassius Clay): the PSA barcode OCR'd as
  // a gibberish letter blob ("HHHHHHL") and fused onto the cert row. It must
  // not leak into variety alongside the real "HAND CUT" text.
  it("keeps an OCR'd barcode blob sharing the cert row out of variety", () => {
    const result = normalizePsaLabel(
      syntheticColumn(["1960 HEMMETS JOURNAL #23", "CASSIUS CLAY MINT", "HAND CUT 9", "HHHHHHL 73878804", "23. Cassius Clay"])
    );
    expect(result.fields.certNumber).toBe("73878804");
    expect(result.fields.grade).toBe("9");
    expect(result.fields.variety).toBe("HAND CUT");
  });
});
