import { CardRecord } from "../engine";

/**
 * Common interface every destination (CSV, Sheets, ...) implements. Ship one
 * live adapter in v1 (CSV/clipboard) — the rest of the app talks to this
 * interface, never to a specific destination directly, so adding Sheets
 * later (build order step 9) doesn't touch anything outside adapters/.
 */
export interface DestinationAdapter {
  readonly id: string;
  readonly label: string;
  export(records: CardRecord[]): Promise<ExportResult>;
}

export interface ExportResult {
  success: boolean;
  message: string;
}
