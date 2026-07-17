// Deployed with: supabase functions deploy log-debug-export
//
// Server-side counterpart to adapters/debugLog.ts. Runs with the service
// role key (Supabase auto-injects SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
// into every Edge Function's environment — never set by hand, never shipped
// to the client) so it can upload debug photos and insert debug_exports
// rows without depending on client-side RLS at all. The app authenticates
// the *function call* with its own public anon key (safe to embed — it only
// grants "can invoke this one narrow function", not direct table/storage
// access), matching Deno.serve's default JWT verification.

import { createClient } from "jsr:@supabase/supabase-js@2";

interface DebugItem {
  certNumber: string;
  grade: string;
  gradeLabel?: string;
  year: string;
  brand: string;
  subject: string;
  cardNumber?: string;
  variety?: string;
  qualifiers?: string[];
  confidence: number;
  readMethod: string;
  rawText?: string;
  /** Base64-encoded JPEG, no data: URI prefix. Optional — a failed local read shouldn't drop the rest of the row. */
  photoBase64?: string;
  // Immutable baseline from the first OCR/cache read (storage/captureQueue.ts's
  // original_record_json), paired with the final values above so accuracy can
  // be computed later. Omitted for legacy queue items with no recorded baseline.
  originalCertNumber?: string;
  originalGrade?: string;
  originalGradeLabel?: string;
  originalYear?: string;
  originalBrand?: string;
  originalSubject?: string;
  originalCardNumber?: string;
  originalVariety?: string;
}

interface RequestBody {
  tabName: string;
  items: DebugItem[];
}

const DEBUG_PHOTO_BUCKET = "debug-photos";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "POST only" }), { status: 405 });
  }

  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON body" }), { status: 400 });
  }

  const { tabName, items } = body;
  if (!tabName || !Array.isArray(items) || items.length === 0) {
    return new Response(JSON.stringify({ ok: false, error: "Missing tabName or items" }), { status: 400 });
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    const rows = await Promise.all(
      items.map(async (item, i) => {
        let photoUrl: string | null = null;

        if (item.photoBase64) {
          const bytes = Uint8Array.from(atob(item.photoBase64), (c) => c.charCodeAt(0));
          const path = `${tabName}/${Date.now()}-${i}.jpg`;
          const { error: uploadError } = await supabase.storage
            .from(DEBUG_PHOTO_BUCKET)
            .upload(path, bytes, { contentType: "image/jpeg", upsert: true });
          if (!uploadError) {
            photoUrl = supabase.storage.from(DEBUG_PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
          }
        }

        return {
          tab_name: tabName,
          cert_number: item.certNumber,
          grade: item.grade,
          grade_label: item.gradeLabel ?? null,
          year: item.year,
          brand: item.brand,
          subject: item.subject,
          card_number: item.cardNumber ?? null,
          variety: item.variety ?? null,
          qualifiers: item.qualifiers ?? null,
          confidence: item.confidence,
          read_method: item.readMethod,
          raw_text: item.rawText ?? null,
          photo_url: photoUrl,
          original_cert_number: item.originalCertNumber ?? null,
          original_grade: item.originalGrade ?? null,
          original_grade_label: item.originalGradeLabel ?? null,
          original_year: item.originalYear ?? null,
          original_brand: item.originalBrand ?? null,
          original_subject: item.originalSubject ?? null,
          original_card_number: item.originalCardNumber ?? null,
          original_variety: item.originalVariety ?? null,
        };
      })
    );

    const { error: insertError } = await supabase.from("debug_exports").insert(rows);
    if (insertError) {
      return new Response(JSON.stringify({ ok: false, error: insertError.message }), { status: 500 });
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 500 });
  }
});
