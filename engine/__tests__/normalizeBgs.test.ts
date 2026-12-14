import { detectGrader, normalizeAsGrader, normalizeBgsLabel, normalizeLabel } from "../normalize";
import { syntheticColumn } from "../__fixtures__/realLabelSamples";

// Real BGS OCR captured through the app (raw text from the review screen's
// debug view), across label eras and card types — base, inserts, parallels, and
// dual-graded autographs. These replaced the earlier hand-modeled fixtures once
// real captures showed the true layout: the grade label rides the top subgrade
// row ("... CORNERS 9.5 GEM MINT"), the overall grade trails the subject row
// ("#325A JUSTIN HERBERT 9.5"), and autographs carry a second trailing grade.
//
// subject deliberately asserts only that it contains the player — the
// insert/parallel that OCR merges onto the subject row ("SUNDAY KINGS", "RR",
// "/99 RED") isn't yet split out; that's a documented BGS gap, same class as the
// PSA variety gaps. Core fields (cert/grade/label/year/brand/card#/auto) are
// exact.

interface BgsSample {
  id: string;
  lines: string[];
  expected: {
    year: string;
    brand: string;
    cardNumber: string;
    grade: string;
    gradeLabel: string;
    certNumber: string;
    variety?: string;
    autographGrade?: string;
    /** Player the subject must contain. Defaults to "JUSTIN HERBERT" (most samples). */
    subjectContains?: string;
  };
}

const bgsSamples: BgsSample[] = [
  {
    id: "2020-panini-prizm-herbert-325a",
    lines: [
      "2020 PANINI PRIZM",
      "#325A JUSTIN HERBERT 9.5",
      "CENTERING 9 CORNERS 9.5 GEM MINT",
      "BECKETTO EDGES 9.5 SURFACE 9.5 0014009178",
      "PANINI",
      "ROOKH",
      "RC PRIZM",
      "10",
    ],
    expected: { year: "2020", brand: "PANINI PRIZM", cardNumber: "325A", grade: "9.5", gradeLabel: "GEM MINT", certNumber: "0014009178" },
  },
  {
    id: "2025-donruss-optic-sunday-kings-herbert",
    lines: [
      "2025 DONRUSS OPTIC",
      "B #3 JUSTIN HERBERT SUNDAY KINGS 9.5",
      "CENTERING 9.5 CORNERS 9.5 GEM MINT",
      "BECKETT EDGES 9 SURFACE 9.5 0020058782",
      "OPTIC",
      "Sunkay Vings JUSTIN HERBER!",
      "IOS ANGELES CHARGERS",
    ],
    expected: { year: "2025", brand: "DONRUSS OPTIC", cardNumber: "3", grade: "9.5", gradeLabel: "GEM MINT", certNumber: "0020058782" },
  },
  {
    id: "2020-panini-phoenix-rookie-rising-herbert",
    lines: [
      "M8/s-11600.webp",
      "2020 PANINI PHOENIX",
      "B. #3 JUSTIN HERBERT ROOKIE RISING 10",
      "PRISTINE",
      "CENTERING 10 CORNERS 10",
      "BECKETT® EDGES 9.5 SURFACE 10 0013566501",
      "ROUKIEKY RISING",
      "JUSTI HERBERT • LOS ANCELES CHARCERS",
    ],
    expected: { year: "2020", brand: "PANINI PHOENIX", cardNumber: "3", grade: "10", gradeLabel: "PRISTINE", certNumber: "0013566501" },
  },
  {
    id: "2022-chronicles-prizm-black-signatures-herbert-auto",
    lines: [
      "2022 CHRONICLES PRIZM BLACK",
      "SIGNATURES BECKETT",
      "#S JUSTIN HERBERT/99 RED 9.5 10",
      "CENTERING 9.5 CORNERS 9.5 GEM MINT AUTOGRAPH",
      "EDGES 9.5 SURFACE 9 0016062645",
      "CITICN",
      "Ju2tio",
      "JUSTIN HERBERT",
      "CHARGERS M",
    ],
    expected: {
      year: "2022",
      brand: "CHRONICLES PRIZM BLACK",
      cardNumber: "S",
      grade: "9.5",
      gradeLabel: "GEM MINT",
      certNumber: "0016062645",
      variety: "SIGNATURES",
      autographGrade: "10",
    },
  },
  {
    id: "2020-donruss-optic-wave-herbert",
    lines: [
      "2020 DONRUSS OPTIC",
      "WAVE",
      "#153 JUSTIN HERBERT RR 9.5",
      "CENTERING 9 CORNERS 9.5 GEM MINT",
      "BECKETT® EDGES 10 SURFACE 9.5 0014204340",
      "RATEL",
      "ROOKIE",
      "OPTIC",
      "JUSTIN HERBERT",
      "LOS ANGELES CHARGERS",
    ],
    expected: { year: "2020", brand: "DONRUSS OPTIC", cardNumber: "153", grade: "9.5", gradeLabel: "GEM MINT", certNumber: "0014204340", variety: "WAVE" },
  },
  {
    id: "2020-panini-plates-patches-upper-echelon-herbert-auto",
    lines: [
      "2020 PANINI PLATES & PATCHES",
      "ROOKIE UPPER ECHELON AUTOS BECKETT",
      "BLUE #3 JUSTIN HERBERT/20 9 10",
      "CENTERING 9.5 CORNERS 9 MINT AUTOGRAPH",
      "EDGES 8.5 SURFACE 0012889329",
      "UPPER E LE ON",
      "fta-ia JOCTЙ HERBERT",
    ],
    expected: {
      year: "2020",
      brand: "PANINI PLATES & PATCHES",
      cardNumber: "3",
      grade: "9",
      gradeLabel: "MINT",
      certNumber: "0012889329",
      variety: "ROOKIE UPPER ECHELON AUTOS",
      autographGrade: "10",
    },
  },
  {
    // Different layout from the Herbert samples: subgrades OCR'd *inline* on the
    // subject row, the grade label (PRISTINE) inline too, and the autograph
    // grade on the insert row next to BECKETT rather than trailing the subject.
    // Caught three bugs — grade label matched "EX" inside "ALEX", subgrades
    // polluted the subject, and the auto grade wasn't recovered.
    id: "2017-topps-high-tek-autographs-blackout-bregman-auto",
    lines: [
      "Shop live events Discover exclus",
      "2017 TOPPS HIGH TEK",
      "AUTOGRAPHS BLACKOUT 10 BECKETT",
      "#HTABR ALEX BREGMAN CENTERING 10 CORNERS 10 PRISTINE 10",
      "EDGES 10 SURFACE 9.5 0010286481 AUTOGRAPH",
      "SMER",
    ],
    expected: {
      year: "2017",
      brand: "TOPPS HIGH TEK",
      cardNumber: "HTABR",
      grade: "10",
      gradeLabel: "PRISTINE",
      certNumber: "0010286481",
      variety: "AUTOGRAPHS BLACKOUT",
      autographGrade: "10",
      subjectContains: "ALEX BREGMAN",
    },
  },
];

describe("detectGrader", () => {
  it("detects BGS from every real BGS capture", () => {
    for (const s of bgsSamples) {
      expect(detectGrader(syntheticColumn(s.lines))).toBe("BGS");
    }
  });

  it("defaults to PSA when there's no BGS cue", () => {
    expect(detectGrader(syntheticColumn(["2019 TOPPS CHROME", "MIKE TROUT", "#100", "GEM MT", "10", "46286211"]))).toBe("PSA");
  });
});

describe("normalizeLabel — dispatch", () => {
  it("routes a BGS capture to the BGS normalizer and tags the grader", () => {
    const result = normalizeLabel(syntheticColumn(bgsSamples[0].lines));
    expect(result.grader).toBe("BGS");
    expect(result.fields.gradeLabel).toBe("GEM MINT");
  });

  it("routes a PSA label to the PSA normalizer and tags the grader", () => {
    const result = normalizeLabel(syntheticColumn(["2019 TOPPS CHROME", "MIKE TROUT", "#100", "GEM MT", "10", "46286211"]));
    expect(result.grader).toBe("PSA");
    expect(result.fields.subject).toBe("MIKE TROUT");
  });
});

describe("normalizeBgsLabel — real captures", () => {
  it.each(bgsSamples)("core fields for $id", (sample) => {
    const { fields } = normalizeBgsLabel(syntheticColumn(sample.lines));
    expect(fields.year).toBe(sample.expected.year);
    expect(fields.brand).toBe(sample.expected.brand);
    expect(fields.cardNumber).toBe(sample.expected.cardNumber);
    expect(fields.grade).toBe(sample.expected.grade);
    expect(fields.gradeLabel).toBe(sample.expected.gradeLabel);
    expect(fields.certNumber).toBe(sample.expected.certNumber);
    expect(fields.autographGrade).toBe(sample.expected.autographGrade);
    if (sample.expected.variety !== undefined) {
      expect(fields.variety).toBe(sample.expected.variety);
    }
    // subject always carries the player, even where an insert bleeds in.
    expect(fields.subject).toContain(sample.expected.subjectContains ?? "JUSTIN HERBERT");
  });

  // The Review-screen grader override re-parses from stored raw OCR text. That
  // text is exactly the reconstructed lines joined by "\n", so re-parsing under
  // the same grader must reproduce the original read (no observations needed).
  it("re-parses from rawText identically to the observation-based read", () => {
    for (const sample of bgsSamples) {
      const fromObservations = normalizeBgsLabel(syntheticColumn(sample.lines)).fields;
      const fromRawText = normalizeAsGrader(sample.lines.join("\n"), "BGS").fields;
      expect(fromRawText).toEqual(fromObservations);
    }
  });

  it("separates the autograph grade instead of merging it into the card grade", () => {
    const auto = normalizeBgsLabel(syntheticColumn(bgsSamples[3].lines)).fields;
    expect(auto.grade).toBe("9.5");
    expect(auto.autographGrade).toBe("10");
    const nonAuto = normalizeBgsLabel(syntheticColumn(bgsSamples[0].lines)).fields;
    expect(nonAuto.autographGrade).toBeUndefined();
  });
});
