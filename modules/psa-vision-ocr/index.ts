import { requireNativeModule } from "expo-modules-core";

export interface NativeTextObservation {
  text: string;
  confidence: number;
  boundingBox: { x: number; y: number; width: number; height: number };
}

interface PsaVisionOcrModule {
  isSupported: boolean;
  extractTextObservations: (uri: string) => Promise<NativeTextObservation[]>;
}

const nativeModule = requireNativeModule<PsaVisionOcrModule>("PsaVisionOcr");

export const isSupported = nativeModule.isSupported;

export async function extractTextObservations(uri: string): Promise<NativeTextObservation[]> {
  const processedUri = uri.replace("file://", "");
  return nativeModule.extractTextObservations(processedUri);
}
