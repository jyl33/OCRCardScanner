import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { CardRecord, NormalizedFields } from "../engine";

const FUNCTION_URL = "https://bufwcmadnqprhzlamkny.supabase.co/functions/v1/ai-fix-card";
// Safe to embed client-side — see adapters/debugLog.ts's identical comment.
// Only authorizes calling this one narrow Edge Function; the real secret
// (ANTHROPIC_API_KEY) lives server-side in supabase/functions/ai-fix-card.
const SUPABASE_ANON_KEY = "sb_publishable_kXXfo4gIyYlmRtnhuov3aw_3CbYCdWX";

interface AiFixResponse {
  ok: boolean;
  fields?: Partial<NormalizedFields>;
  error?: string;
}

/**
 * LLM vision fallback for a low-confidence label read — a suggestion source,
 * not an autonomous write. Unlike logDebugExport, this is a foreground user
 * action (the "Fix with AI" button) so errors are surfaced, not swallowed:
 * the caller is expected to show them (e.g. via Alert) rather than silently
 * doing nothing.
 */
export async function fixCardWithAi(imageUri: string): Promise<Partial<NormalizedFields>> {
  // Defensive, not just belt-and-suspenders: queue items enqueued before the
  // library-pick normalization fix (navigation/AppNavigator.tsx) can still
  // have non-JPEG bytes on disk (e.g. WebP) despite the .jpg-looking URI —
  // Anthropic validates actual bytes against the declared media_type and
  // rejects a mismatch with a 400, so re-encode here regardless of source.
  const normalized = await ImageManipulator.manipulate(imageUri).renderAsync();
  const saved = await normalized.saveAsync({ compress: 1, format: SaveFormat.JPEG });
  const photoBase64 = await new File(saved.uri).base64();

  const response = await fetch(FUNCTION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ photoBase64 }),
  });

  const body = (await response.json()) as AiFixResponse;
  if (!response.ok || !body.ok || !body.fields) {
    throw new Error(body.error ?? `AI fix failed (${response.status}).`);
  }

  return sanitizeAiFields(body.fields);
}

// cardNumber is stored without a leading "#" everywhere else in the app
// (see engine/normalize.ts's CARD_NUMBER_LINE, which captures past the #)
// — the export title adds it back at display time (adapters/sheets.ts). The
// model sometimes includes it directly in the value itself, which without
// this produces a doubled "##" once the export's own "#" gets prepended.
function sanitizeAiFields(fields: Partial<NormalizedFields>): Partial<NormalizedFields> {
  if (!fields.cardNumber) return fields;
  return { ...fields, cardNumber: fields.cardNumber.replace(/^#\s*/, "") };
}

/**
 * Overlays only the fields the AI actually returned onto an existing
 * CardRecord — a field it left out (genuinely unreadable) never overwrites
 * an existing value. Shared by the batch "Fix with AI" queue action;
 * ReviewForm.tsx keeps its own equivalent merge since it operates on a flat
 * string-fields shape, not a full CardRecord.
 */
export function mergeAiFields(record: CardRecord, aiFields: Partial<NormalizedFields>): CardRecord {
  return {
    ...record,
    ...(aiFields.certNumber && { certNumber: aiFields.certNumber }),
    ...(aiFields.grade && { grade: aiFields.grade }),
    ...(aiFields.gradeLabel && { gradeLabel: aiFields.gradeLabel }),
    ...(aiFields.year && { year: aiFields.year }),
    ...(aiFields.brand && { brand: aiFields.brand }),
    ...(aiFields.subject && { subject: aiFields.subject }),
    ...(aiFields.cardNumber && { cardNumber: aiFields.cardNumber }),
    ...(aiFields.variety && { variety: aiFields.variety }),
  };
}

/** Which field keys mergeAiFields actually overlaid — the "AI-assisted" indicator's source of truth. */
export function aiFieldKeys(aiFields: Partial<NormalizedFields>): string[] {
  const keys: (keyof NormalizedFields)[] = [
    "certNumber",
    "grade",
    "gradeLabel",
    "year",
    "brand",
    "subject",
    "cardNumber",
    "variety",
  ];
  return keys.filter((key) => !!aiFields[key]);
}
