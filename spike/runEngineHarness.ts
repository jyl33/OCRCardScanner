import { Asset } from "expo-asset";
import { File, Paths } from "expo-file-system";

import { CardRecord, onDeviceOcrSupported, readCard } from "../engine";
import { samples } from "./manifest.generated";
import { EngineFieldResult, scoreEngineFields } from "./scoring";
import truthJson from "./truth.json";
import { TruthFile } from "./types";

const truth = truthJson as TruthFile;

export interface EngineImageReport {
  id: string;
  era?: string;
  confidence?: number;
  rawText?: string;
  fieldResults: EngineFieldResult[];
  missingTruth: boolean;
  error?: string;
}

export interface EngineHarnessReport {
  generatedAt: string;
  isSupported: boolean;
  totalImages: number;
  imagesWithTruth: number;
  fieldAccuracy: Record<string, { pass: number; total: number; rate: number }>;
  fieldAccuracyByEra: Record<string, Record<string, { pass: number; total: number; rate: number }>>;
  confidenceStats: { average: number; min: number; max: number; below50: number; below80: number };
  images: EngineImageReport[];
}

export const ENGINE_HARNESS_REPORT_FILENAME = "engine-harness-report.json";

export async function runEngineHarness(): Promise<EngineHarnessReport> {
  const images: EngineImageReport[] = [];

  for (const sample of samples) {
    const entry = truth[sample.id];

    try {
      const asset = Asset.fromModule(sample.module);
      await asset.downloadAsync();
      const uri = asset.localUri ?? asset.uri;

      const outcome = await readCard({ id: sample.id, imageUri: uri });

      if (outcome.status === "error") {
        images.push({ id: sample.id, era: entry?.era, fieldResults: [], missingTruth: !entry, error: outcome.message });
        continue;
      }

      const record: CardRecord = outcome.record;
      const fieldResults = entry ? scoreEngineFields(record, entry) : [];

      images.push({
        id: sample.id,
        era: entry?.era,
        confidence: record.meta.confidence,
        rawText: record.meta.rawText,
        fieldResults,
        missingTruth: !entry,
      });
    } catch (err) {
      images.push({
        id: sample.id,
        era: entry?.era,
        fieldResults: [],
        missingTruth: !entry,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const fieldAccuracy: EngineHarnessReport["fieldAccuracy"] = {};
  const fieldAccuracyByEra: EngineHarnessReport["fieldAccuracyByEra"] = {};
  for (const img of images) {
    for (const fr of img.fieldResults) {
      bump(fieldAccuracy, fr.field, fr.pass);
      if (img.era) {
        const eraBucket = (fieldAccuracyByEra[img.era] ??= {});
        bump(eraBucket, fr.field, fr.pass);
      }
    }
  }
  finalizeRates(fieldAccuracy);
  Object.values(fieldAccuracyByEra).forEach(finalizeRates);

  const confidences = images.map((i) => i.confidence).filter((c): c is number => c !== undefined);
  const confidenceStats = {
    average: confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : 0,
    min: confidences.length ? Math.min(...confidences) : 0,
    max: confidences.length ? Math.max(...confidences) : 0,
    below50: confidences.filter((c) => c < 0.5).length,
    below80: confidences.filter((c) => c < 0.8).length,
  };

  const report: EngineHarnessReport = {
    generatedAt: new Date().toISOString(),
    isSupported: onDeviceOcrSupported,
    totalImages: images.length,
    imagesWithTruth: images.filter((i) => !i.missingTruth).length,
    fieldAccuracy,
    fieldAccuracyByEra,
    confidenceStats,
    images,
  };

  new File(Paths.document, ENGINE_HARNESS_REPORT_FILENAME).write(JSON.stringify(report, null, 2));

  return report;
}

function bump(bucket: Record<string, { pass: number; total: number; rate: number }>, field: string, pass: boolean) {
  const entry = (bucket[field] ??= { pass: 0, total: 0, rate: 0 });
  entry.total += 1;
  if (pass) entry.pass += 1;
}

function finalizeRates(bucket: Record<string, { pass: number; total: number; rate: number }>) {
  for (const entry of Object.values(bucket)) {
    entry.rate = entry.total ? entry.pass / entry.total : 0;
  }
}
