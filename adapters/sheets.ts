import { CardRecord } from "../engine";
import { QueueItem } from "../storage/captureQueue";
import { getSetting, setSetting } from "../storage/settings";
import { ExportResult } from "./types";
import { logDebugExport } from "./debugLog";
import { getValidGoogleAccessToken } from "./googleAuth";

const SHEET_ID_KEY = "sheets.spreadsheetId";

// Original 8-column format — kept for reverting back to once the beta
// feedback period settles. See recordToRow below for what's live now.
// const HEADER_ROW = ["Cert Number", "Grade", "Grade Label", "Year", "Brand", "Subject", "Card Number", "Variety"];

// Compact 3-column format requested by the first beta tester: Date, Cert
// Number, and a single free-text title string. A real header on every
// column (not a blank A1) — Google Sheets' values.append determines where
// existing data ends by scanning the first column of the target range, so
// a blank A1 made it misread every tab as empty and overwrite from row 1
// on subsequent exports. Never leave A1 blank again.
const HEADER_ROW = ["Date", "Cert", "Title"];

// The spreadsheet itself is a stable Settings-level choice — the tab within
// it is not. A dealer targets a different tab per batch/customer (e.g.
// "Blez 7/14"), so tab name is supplied at export time instead of being
// pre-configured — see exportRecordsToSheet below.
export async function getSheetConfig(): Promise<{ spreadsheetId: string | null }> {
  const spreadsheetId = await getSetting(SHEET_ID_KEY);
  return { spreadsheetId };
}

export async function setSheetConfig(spreadsheetId: string): Promise<void> {
  await setSetting(SHEET_ID_KEY, spreadsheetId.trim());
}

// function recordToRow(r: CardRecord): string[] {
//   return [r.certNumber, r.grade, r.gradeLabel ?? "", r.year, r.brand, r.subject, r.cardNumber ?? "", r.variety ?? ""];
// }

// M/D/YYYY, no leading zeros — matches the tester's existing sheet format.
function formatExportDate(date: Date): string {
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

function recordToRow(r: CardRecord): string[] {
  const title = [
    r.year,
    r.brand,
    r.subject,
    r.variety ?? "",
    r.cardNumber ? `#${r.cardNumber}` : "",
    r.grade ? `${r.grader} ${r.grade}` : r.grader,
  ]
    .filter((part) => part.trim() !== "")
    .join(" ")
    .toUpperCase();

  return [formatExportDate(new Date()), r.certNumber, title];
}

async function sheetsFetch(accessToken: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`https://sheets.googleapis.com/v4/spreadsheets/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function describeSheetsError(response: Response): Promise<string> {
  if (response.status === 401) return "Google Sheets connection expired — reconnect and try again.";
  if (response.status === 403) return "No permission to write to that spreadsheet — check it's shared with your Google account.";
  if (response.status === 404) return "Spreadsheet not found — double check the ID.";
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `Sheets API error (${response.status}).`;
  } catch {
    return `Sheets API error (${response.status}).`;
  }
}

// Creates the tab if it doesn't already exist — a dealer types a new batch
// name ("Blez 7/14") most of the time, but re-using one later (adding more
// cards to the same customer's tab the same day) should just append, not error.
async function ensureTabExists(accessToken: string, spreadsheetId: string, tabName: string): Promise<{ ok: boolean; message?: string }> {
  const getResponse = await sheetsFetch(accessToken, `${spreadsheetId}?fields=sheets.properties.title`);
  if (!getResponse.ok) {
    return { ok: false, message: await describeSheetsError(getResponse) };
  }
  const body = (await getResponse.json()) as { sheets?: { properties: { title: string } }[] };
  const exists = (body.sheets ?? []).some((s) => s.properties.title === tabName);
  if (exists) return { ok: true };

  const createResponse = await sheetsFetch(accessToken, `${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tabName } } }] }),
  });
  if (!createResponse.ok) {
    return { ok: false, message: await describeSheetsError(createResponse) };
  }
  return { ok: true };
}

// The one live authenticated destination for v1 — see docs/brief.md. Not
// shaped as a DestinationAdapter (unlike csvClipboardAdapter) since it needs
// a tab name supplied per call rather than a single fixed config; called
// directly from screens/QueueFooter.tsx instead.
export async function exportRecordsToSheet(items: QueueItem[], tabName: string): Promise<ExportResult> {
  if (items.length === 0) {
    return { success: false, message: "Nothing to export yet." };
  }
  if (!tabName.trim()) {
    return { success: false, message: "Name the tab first." };
  }

  const records: CardRecord[] = items.map((item) => item.record!);

  const accessToken = await getValidGoogleAccessToken();
  if (!accessToken) {
    return { success: false, message: "Connect Google Sheets first." };
  }

  const { spreadsheetId } = await getSheetConfig();
  if (!spreadsheetId) {
    return { success: false, message: "Set a target spreadsheet first." };
  }

  try {
    const ensured = await ensureTabExists(accessToken, spreadsheetId, tabName);
    if (!ensured.ok) {
      return { success: false, message: ensured.message ?? "Couldn't create the tab." };
    }

    // Write a header row only if the tab doesn't already have one.
    const checkResponse = await sheetsFetch(accessToken, `${spreadsheetId}/values/${encodeURIComponent(`${tabName}!A1:A1`)}`);
    if (!checkResponse.ok) {
      return { success: false, message: await describeSheetsError(checkResponse) };
    }
    const checkBody = (await checkResponse.json()) as { values?: string[][] };
    const needsHeader = !checkBody.values || checkBody.values.length === 0;
    const values = needsHeader ? [HEADER_ROW, ...records.map(recordToRow)] : records.map(recordToRow);

    // Google's automatic table detection (which relies on A1 having real
    // content — see the HEADER_ROW comment above) finds the end of
    // existing data and appends after it.
    const appendResponse = await sheetsFetch(
      accessToken,
      `${spreadsheetId}/values/${encodeURIComponent(`${tabName}!A1`)}:append?valueInputOption=USER_ENTERED`,
      { method: "POST", body: JSON.stringify({ values }) }
    );
    if (!appendResponse.ok) {
      return { success: false, message: await describeSheetsError(appendResponse) };
    }

    // Fire-and-forget: never let debug logging delay or fail the tester's export.
    logDebugExport(items, tabName);

    return { success: true, message: `Exported ${records.length} card${records.length === 1 ? "" : "s"} to "${tabName}".` };
  } catch (err) {
    return { success: false, message: err instanceof Error ? err.message : "Export failed." };
  }
}
