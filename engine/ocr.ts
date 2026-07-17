import { extractTextObservations, isSupported } from "../modules/psa-vision-ocr";
import { OcrReader, TextObservation } from "./types";

export const onDeviceOcrSupported = isSupported;

export const onDeviceOcrReader: OcrReader = {
  readObservations(imageUri: string): Promise<TextObservation[]> {
    return extractTextObservations(imageUri);
  },
};
