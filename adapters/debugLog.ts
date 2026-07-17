import { File } from "expo-file-system";

import { QueueItem } from "../storage/captureQueue";

const FUNCTION_URL = "https://bufwcmadnqprhzlamkny.supabase.co/functions/v1/log-debug-export";
// Safe to embed client-side — this only authorizes calling this one narrow
// Edge Function, not direct table/storage access. The function itself runs
// server-side with the service role key (never shipped to the client) and
// does the actual database/storage writes — see
// supabase/functions/log-debug-export/index.ts. Direct client-side RLS on
// debug_exports/storage.objects hit an unresolved Supabase-project-level
// quirk (see docs/debug-log-schema.sql), so this sidesteps that entirely.
const SUPABASE_ANON_KEY = "sb_publishable_kXXfo4gIyYlmRtnhuov3aw_3CbYCdWX";

/**
 * Best-effort debug/tracking log to a table the developer owns — OCR
 * confidence, raw text, full field output, and the original photo for every
 * card any tester exports, regardless of which dealer spreadsheet/tab it
 * went to. Never throws and never affects the tester's actual export
 * result; this is purely for debugging accuracy across the beta.
 */
export async function logDebugExport(items: QueueItem[], tabName: string): Promise<void> {
  try {
    const payloadItems = await Promise.all(
      items.map(async (item) => {
        const r = item.record!;
        let photoBase64: string | undefined;
        try {
          photoBase64 = await new File(item.imageUri).base64();
        } catch {
          // No photo is fine — the rest of the debug row still has value.
        }

        const original = item.originalRecord;

        return {
          certNumber: r.certNumber,
          grade: r.grade,
          gradeLabel: r.gradeLabel,
          year: r.year,
          brand: r.brand,
          subject: r.subject,
          cardNumber: r.cardNumber,
          variety: r.variety,
          qualifiers: r.qualifiers,
          confidence: r.meta.confidence,
          readMethod: r.meta.readMethod,
          rawText: r.meta.rawText,
          photoBase64,
          // Immutable baseline from the first OCR/cache read (see
          // storage/captureQueue.ts) — paired with the final values above so
          // accuracy ("% of fields needing no correction") can be computed
          // later via SQL. Omitted (not thrown) if a legacy queue item never
          // got a baseline recorded.
          originalCertNumber: original?.certNumber,
          originalGrade: original?.grade,
          originalGradeLabel: original?.gradeLabel,
          originalYear: original?.year,
          originalBrand: original?.brand,
          originalSubject: original?.subject,
          originalCardNumber: original?.cardNumber,
          originalVariety: original?.variety,
        };
      })
    );

    await fetch(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify({ tabName, items: payloadItems }),
    });
  } catch {
    // Debug logging must never break or block a real export.
  }
}
