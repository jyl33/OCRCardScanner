// Real raw OCR output (captured by the Phase 0 spike, see spike/README.md) paired
// with the human-verified truth data for those same 20 PSA labels. This is the
// normalizer's regression suite — it exercises real label layout variation
// without needing a simulator rebuild per iteration. If you add more Phase 0
// samples later, add their raw OCR output + truth here too.
//
// Fixtures carry TextObservation[] (position-aware) rather than flat strings,
// since normalize.ts now reconstructs row/column layout from bounding boxes
// (see the "two-column-live-capture" fixture below for why). Everything
// captured before that existed is single-column, so syntheticColumn() below
// synthesizes plausible bounding boxes that reduce to the original flat line
// order — these fixtures don't test row/column reconstruction, only that it
// doesn't change anything for label layouts that never needed it.

import { TextObservation } from "../types";

export interface NormalizeFixture {
  id: string;
  observations: TextObservation[];
  expected: {
    certNumber: string;
    grade: string;
    gradeLabel?: string;
    year: string;
    brand: string;
    subject: string;
    cardNumber?: string;
    variety?: string;
  };
}

/** Stacks lines as a single left-aligned column, each its own row — the layout every fixture except one below actually has. */
export function syntheticColumn(lines: string[]): TextObservation[] {
  const rowHeight = 0.05;
  return lines.map((text, i) => ({
    text,
    confidence: 1,
    boundingBox: { x: 0.1, y: 0.05 + i * rowHeight, width: 0.8, height: rowHeight * 0.8 },
  }));
}

export const realLabelFixtures: NormalizeFixture[] = [
  {
    id: "1983-fleer-wade-boggs",
    observations: syntheticColumn(["1983 FLEER", "WADE BOGGS", "#179", "NM-MT", "8", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"]),
    expected: {
      certNumber: "04069209",
      grade: "8",
      gradeLabel: "NM-MT",
      year: "1983",
      brand: "Fleer",
      subject: "Wade Boggs",
      cardNumber: "179",
    },
  },
  {
    // Same physical card, but read live from the phone's camera instead of a
    // bundled test file. Two real-world differences from the fixture above:
    // a leading "PSA" logo line pushes everything down by one, and the grade
    // label + number landed on one merged line ("NM-MT 8") instead of two.
    // Caught a real bug in both subject-indexing and grade parsing — see
    // engine/normalize.ts.
    id: "1983-fleer-wade-boggs-camera-capture",
    observations: syntheticColumn(["PSA", "1983 FLEER", "WADE BOGGS", "#179", "NM-MT 8", "04069209", "PLEER", "BOSTON", "Wade Boggs", "THIRD BASE"]),
    expected: {
      certNumber: "04069209",
      grade: "8",
      gradeLabel: "NM-MT",
      year: "1983",
      brand: "Fleer",
      subject: "Wade Boggs",
      cardNumber: "179",
    },
  },
  {
    // Real device capture of the same card: narrower framing than the
    // camera-capture fixture above merged year+card-number onto one row
    // *and* subject+gradeLabel+grade onto another ("WADE BOGGS NM-MT 8") —
    // SUBJECT_TRAILING_GRADE_LABEL matched the label but not the trailing
    // number, so grade silently stayed blank. See
    // SUBJECT_TRAILING_GRADE_LABEL_WITH_NUMBER in normalize.ts.
    id: "1983-fleer-wade-boggs-merged-grade-row",
    observations: syntheticColumn(["1983 FLEER #179", "WADE BOGGS NM-MT 8", "04069209", "FLEER", "Wade Boggs", "THIRD BASE"]),
    expected: {
      certNumber: "04069209",
      grade: "8",
      gradeLabel: "NM-MT",
      year: "1983",
      brand: "Fleer",
      subject: "Wade Boggs",
      cardNumber: "179",
    },
  },
  {
    id: "1989-fleer-bill-ripken",
    observations: syntheticColumn([
      "1989 FLEER",
      "BILL RIPKEN",
      "BLACK BOX OVER ERROR",
      "#616",
      "MINT",
      "9",
      "44625871",
      "BILL RIPKEN",
      "SECOND BASE",
      "ORLO LEG",
      "7",
      "FLEER",
    ]),
    expected: {
      certNumber: "44625871",
      grade: "9",
      gradeLabel: "MINT",
      year: "1989",
      brand: "Fleer",
      subject: "Bill Ripken",
      cardNumber: "616",
      variety: "Black Box Over Error",
    },
  },
  {
    id: "1989-fleer-sticker-michael-jordan",
    observations: syntheticColumn([
      "1989 FLEER STICKER",
      "MICHAEL JORDAN",
      "# 3",
      "NM - MT",
      "8",
      "47107937",
      "FLEER 89 ALL-STARS",
      "21",
      "MICHAEL JORDAN",
      "GUARD",
    ]),
    expected: {
      certNumber: "47107937",
      grade: "8",
      gradeLabel: "NM-MT",
      year: "1989",
      brand: "Fleer Sticker",
      subject: "Michael Jordan",
      cardNumber: "3",
    },
  },
  {
    id: "1990-fleer-larry-bird",
    observations: syntheticColumn([
      "1990 FLEER",
      "LARRY BIRD",
      "#8",
      "GEM MT",
      "10",
      "59966355",
      "150",
      "CELIC)",
      "33",
      "LARRY",
      "BIRD",
      "FORWARD",
      "FLEER 90",
    ]),
    expected: {
      certNumber: "59966355",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "1990",
      brand: "Fleer",
      subject: "Larry Bird",
      cardNumber: "8",
    },
  },
  {
    id: "1991-upper-deck-michael-jordan",
    observations: syntheticColumn([
      "1991 UPPER DECK",
      "MICHAEL JORDAN",
      "#452",
      "GEM MT",
      "10",
      "59563450",
      "+MR GA",
      "AST AGL-STAR",
      "MICHAEL JORDAN",
      "GUARD",
      "alsiargireped",
    ]),
    expected: {
      certNumber: "59563450",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "1991",
      brand: "Upper Deck",
      subject: "Michael Jordan",
      cardNumber: "452",
    },
  },
  {
    id: "1996-skybox-premium-kobe-bryant",
    observations: syntheticColumn(["1996 SKYBOX PREMIUM", "KOBE BRYANT", "#55", "MINT", "9", "75725916", "L", "E", "RY AN", "LOS ANGELES", "PSA"]),
    expected: {
      certNumber: "75725916",
      grade: "9",
      gradeLabel: "MINT",
      year: "1996",
      brand: "Skybox Premium",
      subject: "Kobe Bryant",
      cardNumber: "55",
    },
  },
  {
    id: "2012-topps-chrome-orange-refractor-ben-roethlisberger",
    observations: syntheticColumn([
      "2012 TOPPS CHROME",
      "BEN ROETHLISBERGER",
      "ORANGE REFRACTOR",
      "PSA",
      "#182",
      "GEM MT",
      "10",
      "57565971",
      "gPP",
      "ome)",
      "BEN ROETHLISBERGER-QB",
    ]),
    expected: {
      certNumber: "57565971",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2012",
      brand: "Topps Chrome",
      subject: "Ben Roethlisberger",
      cardNumber: "182",
      variety: "Orange Refractor",
    },
  },
  {
    id: "2016-bowman-prospects-chrome-vladimir-guerrero-jr",
    observations: syntheticColumn([
      "2016 BOWMAN PROSPECTS #BCP55",
      "VLADIMIR GUERRERO JR.",
      "CHROME",
      "MINT",
      "9",
      "FSA",
      "46958948",
      "ST",
      "BOWMAN",
      "Chrome",
      "VLADIMIR",
      "GUERRERO JR.",
      "PSA.",
    ]),
    expected: {
      certNumber: "46958948",
      grade: "9",
      gradeLabel: "MINT",
      year: "2016",
      brand: "Bowman Prospects",
      subject: "Vladimir Guerrero Jr.",
      cardNumber: "BCP55",
      variety: "Chrome",
    },
  },
  {
    id: "2019-panini-revolution-cny-emerald-cam-reddish",
    observations: syntheticColumn([
      "2019 PANINI REVOLUTION",
      "CAM REDDISH",
      "CHINESE NEW YEAR - EMERALD",
      "#109",
      "GEM MT",
      "10",
      "47964340",
      "OTBAN TA)",
      "22",
    ]),
    expected: {
      certNumber: "47964340",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2019",
      brand: "Panini Revolution",
      subject: "Cam Reddish",
      cardNumber: "109",
      variety: "Chinese New Year - Emerald",
    },
  },
  {
    id: "2019-topps-chrome-sapphire-mike-trout",
    observations: syntheticColumn(["2019 TOPPS CHROME", "MIKE TROUT", "SAPPHIRE EDITION", "# 100", "GEM MT", "10", "46286211", "NGE", "TROUT", "MIKE"]),
    expected: {
      certNumber: "46286211",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2019",
      brand: "Topps Chrome",
      subject: "Mike Trout",
      cardNumber: "100",
      variety: "Sapphire Edition",
    },
  },
  {
    // Known Phase 0 failure — wide in-hand display photo, label is a small fraction
    // of the frame. Kept in the suite as a documented "OCR gave us nothing useful"
    // case: the normalizer must degrade to low confidence, not throw or fabricate.
    id: "2020-panini-select-neon-purple-pulsar-anthony-edwards",
    observations: syntheticColumn(["5D BRENKS", "GEM NO", "BILLIN", "ANTHONT EDWARDS", "SELEE"]),
    expected: {
      certNumber: "63023829",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2020",
      brand: "Panini Select",
      subject: "Anthony Edwards",
      cardNumber: "16",
      variety: "Neon Purple Pulsar",
    },
  },
  {
    id: "2022-23-topps-chrome-ucc-gold-refractor-zlatan-ibrahimovic",
    observations: syntheticColumn([
      "2022-23 TOPPS CHROME UCC",
      "ZLATAN IBRAHIMOVIC",
      "GOLD REFRACTOR",
      "#11",
      "NM-MT",
      "8",
      "93690927",
      "chrome",
      "Emirates",
      "FLY BETTER",
      "ZLATAN IBRAHIMOVIC",
      "EWD AC MILAN",
    ]),
    expected: {
      certNumber: "93690927",
      grade: "8",
      gradeLabel: "NM-MT",
      year: "2022-23",
      brand: "Topps Chrome UCC",
      subject: "Zlatan Ibrahimovic",
      cardNumber: "11",
      variety: "Gold Refractor",
    },
  },
  {
    id: "2022-donruss-rated-rookie-sig-choice-shaedon-sharpe",
    observations: syntheticColumn([
      "2022 DONRUSS",
      "SHAEDON SHARPE",
      "RATED ROOKIE SIG-CHOICE",
      "IIIIII",
      "#207",
      "MINT",
      "79743475",
      "BLAZERS",
      "17",
      "SHAEDON SHARPE",
      "TRAIL BLAZERS",
    ]),
    expected: {
      certNumber: "79743475",
      grade: "9",
      gradeLabel: "MINT",
      year: "2022",
      brand: "Donruss",
      subject: "Shaedon Sharpe",
      cardNumber: "207",
      variety: "Rated Rookie Sig-Choice",
    },
  },
  {
    id: "2022-topps-chrome-rk-auto-gold-refractor-spencer-strider",
    observations: syntheticColumn([
      "2022 TOPPS CHROME",
      "SPENCER STRIDER",
      "RK. AUTO - GOLD REFRACTOR",
      "#RASS",
      "MINT",
      "9",
      "68088325",
      "ча",
      "бр-дв",
      "SPENCER STRIDER",
      'ATLANTA BRAVES"',
    ]),
    expected: {
      certNumber: "68088325",
      grade: "9",
      gradeLabel: "MINT",
      year: "2022",
      brand: "Topps Chrome",
      subject: "Spencer Strider",
      cardNumber: "RASS",
      variety: "RK.Auto - Gold Refractor",
    },
  },
  {
    id: "2023-prizm-blue-sparkle-amen-thompson",
    observations: syntheticColumn([
      "2023 PRIZM",
      "AMEN THOMPSON",
      "BLUE SPARKLE",
      "# 150",
      "MINT",
      "9",
      "135408732",
      "ROCKETS",
      "RC",
      "ROCKETS",
      "AMEN THOMPSON",
      "PRIZM",
    ]),
    expected: {
      certNumber: "135408732",
      grade: "9",
      gradeLabel: "MINT",
      year: "2023",
      brand: "Prizm",
      subject: "Amen Thompson",
      cardNumber: "150",
      variety: "Blue Sparkle",
    },
  },
  {
    id: "2023-topps-all-aces-shohei-ohtani",
    observations: syntheticColumn([
      "2023 TOPPS",
      "SHOHEI OHTANI",
      "ALL ACES",
      "PSA",
      "#AA11",
      "MINT",
      "9",
      "93474455",
      "A",
      "tPAS",
      "SHOHEI OHTANI",
      "ANGELS®",
    ]),
    expected: {
      certNumber: "93474455",
      grade: "9",
      gradeLabel: "MINT",
      year: "2023",
      brand: "Topps",
      subject: "Shohei Ohtani",
      cardNumber: "AA11",
      variety: "All Aces",
    },
  },
  {
    id: "2024-bowman-chrome-yoshinobu-yamamoto",
    observations: syntheticColumn([
      "2024 BOWMAN CHROME M/B",
      "YOSHINOBU YAMAMOTO",
      "#73",
      "GEM MT",
      "10",
      "149004725",
      "YOSHINOBU YAMAMOTO",
      "LOS ANGELES DODGERS",
      "Chrome",
    ]),
    expected: {
      certNumber: "149004725",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2024",
      brand: "Bowman Chrome",
      subject: "Yoshinobu Yamamoto",
      cardNumber: "73",
      // NOTE: "M/B" is merged onto the year/brand line by OCR, not on its own
      // line — the normalizer does not currently recover it. Documented gap,
      // see engine/normalize.ts.
      variety: "M/B",
    },
  },
  {
    id: "2024-prizm-fireworks-drake-maye",
    observations: syntheticColumn([
      "2024 PRIZM",
      "DRAKE MAYE",
      "FIREWORKS",
      "PSA",
      "#22",
      "GEM MT",
      "10",
      "110584966",
      "PATRIOTS",
      "ElEE",
      "ERKS",
    ]),
    expected: {
      certNumber: "110584966",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2024",
      brand: "Prizm",
      subject: "Drake Maye",
      cardNumber: "22",
      variety: "Fireworks",
    },
  },
  {
    id: "2025-topps-vintage-stock-james-wood",
    observations: syntheticColumn(["2025 TOPPS", "JAMES WOOD", "VINTAGE STOCK", "# 181", "MINT", "9", "124046871", "Nationals", "RC", "JAMES WOOD", "LF"]),
    expected: {
      certNumber: "124046871",
      grade: "9",
      gradeLabel: "MINT",
      year: "2025",
      brand: "Topps",
      subject: "James Wood",
      cardNumber: "181",
      variety: "Vintage Stock",
    },
  },
  {
    id: "2026-topps-now-fernando-mendoza",
    observations: syntheticColumn([
      "2026 TOPPS NOW",
      "FERNANDO MENDOZA",
      "#FMEN",
      "GEM MT",
      "10",
      "163233474",
      "APR",
      "RC",
      "FERNANDO MENDOZA",
      "RAIDERS 15T OVERALL 2026 NFL DRAFT SELECTION",
    ]),
    expected: {
      certNumber: "163233474",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2026",
      brand: "Topps Now",
      subject: "Fernando Mendoza",
      cardNumber: "FMEN",
    },
  },
  {
    // Same physical card as "2019-panini-revolution-cny-emerald-cam-reddish"
    // above, but captured live through the app's camera instead of Phase 0's
    // bundled photo. This label uses a genuine two-column layout — card
    // number sharing row 1 with year/brand, grade label sharing row 2 with
    // subject, grade number trailing the variety text on row 3 — and Vision
    // detected it as such (real raw text, not synthesized). The Phase 0
    // fixture happened to read this same label in simple top-to-bottom
    // order; this one didn't, which is exactly what caught the bug: the
    // sequential-position normalizer had no way to tell "#109" apart from a
    // second subject line. Bounding boxes here are hand-modeled to match the
    // described layout, not captured from the device — good enough to prove
    // the row/column reconstruction logic, but worth swapping for real
    // captured values if this card gets rescanned.
    id: "2019-panini-revolution-cny-emerald-cam-reddish-two-column-live-capture",
    observations: [
      { text: "2019 PANINI REVOLUTION", confidence: 0.98, boundingBox: { x: 0.05, y: 0.05, width: 0.45, height: 0.04 } },
      { text: "#109", confidence: 0.95, boundingBox: { x: 0.75, y: 0.05, width: 0.15, height: 0.04 } },
      { text: "CAM REDDISH", confidence: 0.97, boundingBox: { x: 0.05, y: 0.12, width: 0.3, height: 0.04 } },
      { text: "GEM MT", confidence: 0.96, boundingBox: { x: 0.7, y: 0.12, width: 0.2, height: 0.04 } },
      // Vision merged this row into one observation rather than splitting
      // left/right — the same OCR grouping nondeterminism that caused the
      // original bug, just going the other way this time.
      { text: "CHINESE NEW YEAR - EMERALD 10", confidence: 0.9, boundingBox: { x: 0.05, y: 0.19, width: 0.9, height: 0.04 } },
      // Real device capture merged the "PSA" logo text and the cert number
      // into one row ("PSA 47964340") instead of splitting them — this broke
      // certNumber (exact-match only), which cascaded into losing the anchor
      // boundary for grade/variety too. See CERT_NUMBER_EMBEDDED in normalize.ts.
      { text: "PSA", confidence: 0.99, boundingBox: { x: 0.1, y: 0.26, width: 0.15, height: 0.03 } },
      { text: "47964340", confidence: 0.99, boundingBox: { x: 0.28, y: 0.262, width: 0.35, height: 0.032 } },
      { text: "ROOKIE", confidence: 0.8, boundingBox: { x: 0.1, y: 0.55, width: 0.2, height: 0.03 } },
      { text: "ATLANTA", confidence: 0.75, boundingBox: { x: 0.1, y: 0.85, width: 0.25, height: 0.03 } },
      { text: "22", confidence: 0.7, boundingBox: { x: 0.4, y: 0.9, width: 0.08, height: 0.03 } },
    ],
    expected: {
      certNumber: "47964340",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2019",
      brand: "Panini Revolution",
      subject: "Cam Reddish",
      cardNumber: "109",
      variety: "Chinese New Year - Emerald",
    },
  },
  {
    // Real beta-tester capture (surfaced via the Supabase debug log, not the
    // Phase 0 spike) — the opposite split from the fixture above. There,
    // "GEM MT" merged onto the subject row. Here it merges onto the
    // year/brand row instead ("2024 TOPPS NOW GEM MT"), leaving only the
    // bare grade number "10" to trail the subject row ("SHOHEI OHTANI 10")
    // with no label of its own. Before the fix, this left grade and
    // gradeLabel both blank and dumped "GEM MT"/"10" into brand/subject.
    id: "2024-topps-now-shohei-ohtani-grade-label-on-brand-row",
    observations: [
      { text: "2024 TOPPS NOW", confidence: 0.97, boundingBox: { x: 0.05, y: 0.05, width: 0.4, height: 0.04 } },
      { text: "GEM MT", confidence: 0.9, boundingBox: { x: 0.7, y: 0.065, width: 0.2, height: 0.03 } },
      { text: "SHOHEI OHTANI", confidence: 0.97, boundingBox: { x: 0.05, y: 0.12, width: 0.35, height: 0.04 } },
      { text: "10", confidence: 0.9, boundingBox: { x: 0.85, y: 0.135, width: 0.08, height: 0.03 } },
      { text: "93869155", confidence: 0.99, boundingBox: { x: 0.1, y: 0.26, width: 0.35, height: 0.032 } },
    ],
    expected: {
      certNumber: "93869155",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2024",
      brand: "Topps Now",
      subject: "Shohei Ohtani",
    },
  },
  {
    // Real beta-tester capture (debug_exports, cert 162860882) — three other
    // photos of this exact same physical card (certs 162860883, 162860884,
    // 162954336) all read correctly, with "LUFFY & ACE GEM MT" landing
    // together on the subject row. On this one, groupIntoRows' bounding-box
    // clustering put "LUFFY & ACE" on the year/brand row instead, leaving
    // the subject row with nothing but the bare grade label "GEM MT" and the
    // grade number "10" isolated on its own row after that. Before the fix,
    // this produced subject "Gem Mt" (the grade label mistaken for the
    // subject) and variety "10" (the grade number double-counted into the
    // variety window). brand is left with "Luffy & Ace" still stuck in it —
    // a documented, accepted gap (see the subject-extraction branch in
    // normalize.ts for why it isn't recoverable) — but subject/variety no
    // longer confidently report wrong data, and the blank subject brings
    // confidence down enough to surface the card for review.
    id: "2026-one-piece-st30-luffy-ace-subject-merged-onto-brand-row",
    observations: syntheticColumn(["2026 ONE PIECE ST30 JP LUFFY & ACE #001", "GEM MT", "10", "162860882"]),
    expected: {
      certNumber: "162860882",
      grade: "10",
      gradeLabel: "GEM MT",
      year: "2026",
      brand: "One Piece St30 Jp Luffy & Ace",
      subject: "",
      cardNumber: "001",
    },
  },
];
