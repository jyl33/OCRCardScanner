import { Asset } from "expo-asset";
import { File, Paths } from "expo-file-system";
import { extractTextFromImage, isSupported } from "expo-text-extractor";

import { samples } from "./manifest.generated";
import { naiveParse, NaiveParsed } from "./naiveParse";
import { FieldResult, scoreOcrTextMatch } from "./scoring";
import truthJson from "./truth.json";
import { TruthFile } from "./types";

const truth = truthJson as TruthFile;

export interface ImageReport {
  id: string;
  era?: string;
  rawLines: string[];
  fieldResults: FieldResult[];
  naiveParsed: NaiveParsed;
  naiveMatches: { certNumber: boolean; year: boolean; grade: boolean };
  missingTruth: boolean;
  error?: string;
}

export interface SpikeReport {
  generatedAt: string;
  isSupported: boolean;
  totalImages: number;
  imagesWithTruth: number;
  fieldAccuracy: Record<string, { pass: number; total: number; rate: number }>;
  naiveParseAccuracy: { certNumber: number; year: number; grade: number };
  images: ImageReport[];
}

export const SPIKE_REPORT_FILENAME = "spike-report.json";

export async function runSpikeHarness(): Promise<SpikeReport> {
  const images: ImageReport[] = [];

  for (const sample of samples) {
    const entry = truth[sample.id];

    try {
      const asset = Asset.fromModule(sample.module);
      await asset.downloadAsync();
      const uri = asset.localUri ?? asset.uri;

      const rawLines = await extractTextFromImage(uri);
      const fieldResults = entry ? scoreOcrTextMatch(rawLines, entry) : [];
      const naiveParsed = naiveParse(rawLines);

      const naiveMatches = {
        certNumber: !!entry && naiveParsed.certNumber === entry.certNumber,
        year: !!entry && naiveParsed.year === entry.year,
        grade:
          !!entry &&
          !!naiveParsed.grade &&
          naiveParsed.grade.toLowerCase().includes(entry.grade.toLowerCase()),
      };

      images.push({
        id: sample.id,
        era: entry?.era,
        rawLines,
        fieldResults,
        naiveParsed,
        naiveMatches,
        missingTruth: !entry,
      });
    } catch (err) {
      images.push({
        id: sample.id,
        era: entry?.era,
        rawLines: [],
        fieldResults: [],
        naiveParsed: {},
        naiveMatches: { certNumber: false, year: false, grade: false },
        missingTruth: !entry,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const fieldAccuracy: SpikeReport["fieldAccuracy"] = {};
  for (const img of images) {
    for (const fr of img.fieldResults) {
      const bucket = (fieldAccuracy[fr.field] ??= { pass: 0, total: 0, rate: 0 });
      bucket.total += 1;
      if (fr.ocrTextMatch) bucket.pass += 1;
    }
  }
  for (const bucket of Object.values(fieldAccuracy)) {
    bucket.rate = bucket.total ? bucket.pass / bucket.total : 0;
  }

  const imagesWithTruth = images.filter((i) => !i.missingTruth).length;
  const naiveParseAccuracy = {
    certNumber: rate(images, (i) => i.naiveMatches.certNumber, imagesWithTruth),
    year: rate(images, (i) => i.naiveMatches.year, imagesWithTruth),
    grade: rate(images, (i) => i.naiveMatches.grade, imagesWithTruth),
  };

  const report: SpikeReport = {
    generatedAt: new Date().toISOString(),
    isSupported,
    totalImages: images.length,
    imagesWithTruth,
    fieldAccuracy,
    naiveParseAccuracy,
    images,
  };

  new File(Paths.document, SPIKE_REPORT_FILENAME).write(JSON.stringify(report, null, 2));

  return report;
}

function rate(images: ImageReport[], pred: (i: ImageReport) => boolean, denominator: number): number {
  if (denominator === 0) return 0;
  return images.filter((i) => !i.missingTruth && pred(i)).length / denominator;
}
