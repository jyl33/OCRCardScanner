import * as Clipboard from "expo-clipboard";

import { CardRecord } from "../engine";
import { DestinationAdapter, ExportResult } from "./types";

const CSV_HEADER = ["Cert Number", "Grade", "Grade Label", "Year", "Brand", "Subject", "Card Number", "Variety"];

function toCsvValue(value: string | undefined): string {
  const s = value ?? "";
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Exported for testing and for anything else that needs raw CSV text without the clipboard side effect. */
export function recordsToCsv(records: CardRecord[]): string {
  const rows = records.map((r) =>
    [r.certNumber, r.grade, r.gradeLabel ?? "", r.year, r.brand, r.subject, r.cardNumber ?? "", r.variety ?? ""]
      // Uppercased to match every other surface in the app — the review form,
      // the history/queue lists, and the Sheets export all force-uppercase
      // (see ReviewForm's uppercaseInput and sheets.ts). The normalizer no
      // longer casing-normalizes text fields, so this is the single place that
      // sets the exported casing.
      .map((value) => toCsvValue(value.toUpperCase()))
      .join(",")
  );
  return [CSV_HEADER.join(","), ...rows].join("\n");
}

// The universal destination: every dealer tool on the list imports CSV, so a
// clean paste-able CSV makes the app compatible with all of them on day one
// with zero integrations. See docs/brief.md.
export const csvClipboardAdapter: DestinationAdapter = {
  id: "csv-clipboard",
  label: "Copy as CSV",
  async export(records: CardRecord[]): Promise<ExportResult> {
    if (records.length === 0) {
      return { success: false, message: "Nothing to export yet." };
    }
    await Clipboard.setStringAsync(recordsToCsv(records));
    return { success: true, message: `Copied ${records.length} card${records.length === 1 ? "" : "s"} as CSV.` };
  },
};
