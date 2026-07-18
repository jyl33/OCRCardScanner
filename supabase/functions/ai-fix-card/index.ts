// Deployed with: supabase functions deploy ai-fix-card
//
// Server-side counterpart to adapters/aiFix.ts — the "Fix with AI" button's
// LLM fallback for a low-confidence label read. Uses Gemini (flash-lite),
// switched from Claude Haiku 4.5 after real-device accuracy testing on the
// team's north-star card favored Gemini. The Gemini API key lives only here
// (Deno.env, set via `supabase secrets set GEMINI_API_KEY=...`), never
// shipped to the client. The app authenticates the *function call* with its
// own public anon key (safe to embed — see log-debug-export for the same
// pattern), matching Deno.serve's default JWT verification.
//
// This is a suggestion source, not an autonomous write: the client only ever
// merges the returned fields into the Review form's editable state — the
// existing human-confirm gate is untouched.

interface RequestBody {
  /** Base64-encoded JPEG, no data: URI prefix. */
  photoBase64: string;
}

const MODEL = "gemini-flash-lite-latest";

// Gemini's structured-output schema uses uppercase type names (OpenAPI-subset
// format), not standard lowercase JSON Schema — different from the Anthropic
// version this replaced.
//
// sceneDescription + isPsaSlabLabel are a grounding step, not card data: a
// prompt-only "don't guess" instruction proved insufficient in testing —
// flash-lite filled in a fully-fabricated, plausible-looking card record for
// a photo of a desktop wallpaper with no card in it at all. Forcing the
// model to commit to a literal description and an explicit boolean verdict
// *before* it's allowed to emit card fields (propertyOrdering controls
// emission order) measurably reduces that. isPsaSlabLabel is also
// re-checked server-side below — enforced regardless of what else the model
// returns, since the model can still be inconsistent with its own verdict.
const FIELD_SCHEMA = {
  type: "OBJECT",
  properties: {
    sceneDescription: { type: "STRING" },
    isPsaSlabLabel: { type: "BOOLEAN" },
    certNumber: { type: "STRING" },
    grade: { type: "STRING" },
    gradeLabel: { type: "STRING" },
    year: { type: "STRING" },
    brand: { type: "STRING" },
    subject: { type: "STRING" },
    cardNumber: { type: "STRING" },
    variety: { type: "STRING" },
    qualifiers: { type: "ARRAY", items: { type: "STRING" } },
  },
  propertyOrdering: [
    "sceneDescription",
    "isPsaSlabLabel",
    "certNumber",
    "grade",
    "gradeLabel",
    "year",
    "brand",
    "subject",
    "cardNumber",
    "variety",
    "qualifiers",
  ],
  required: ["sceneDescription", "isPsaSlabLabel"],
};

const PROMPT =
  "First, in sceneDescription, literally describe in one plain sentence " +
  "what this photo actually shows — before making any judgment about PSA " +
  "cards. Then set isPsaSlabLabel to true only if that photo genuinely, " +
  "clearly shows a PSA graded trading card slab label. If it's anything " +
  "else (wrong subject entirely, no label visible, too blurry/unclear to " +
  "confirm), set isPsaSlabLabel to false and omit every other field — do " +
  "not invent or guess a plausible-looking card from an unrelated or " +
  "unclear image just because a card was expected. Only if isPsaSlabLabel " +
  "is true, also read the label and return the fields you can actually see " +
  "printed on it — omit (do not guess) any field that isn't legible or " +
  "isn't present. certNumber is the " +
  "PSA cert number. grade is the numeric/text grade as printed (e.g. \"10\", " +
  "\"8.5\", \"AUTHENTIC\"). gradeLabel is the descriptive grade text (e.g. " +
  "\"GEM MT\", \"NM-MT\"). year is exactly as printed, not coerced to a single " +
  "year. brand is the set/brand (e.g. \"Topps Chrome\"). subject is the " +
  "player/card subject name. cardNumber and variety (parallel/insert name, " +
  "print-run suffix, or printed error notation) are often absent — omit them " +
  "rather than guessing. cardNumber is digits/letters only, without a " +
  "leading \"#\" even if one is printed on the label (e.g. \"9\", not " +
  "\"#9\"). qualifiers are grading qualifier codes appended to the grade " +
  "(e.g. \"OC\").";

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

  if (!body.photoBase64) {
    return new Response(JSON.stringify({ ok: false, error: "Missing photoBase64" }), { status: 400 });
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return new Response(JSON.stringify({ ok: false, error: "AI fallback not configured (missing GEMINI_API_KEY)" }), {
      status: 500,
    });
  }

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inline_data: { mime_type: "image/jpeg", data: body.photoBase64 } },
              { text: PROMPT },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: FIELD_SCHEMA,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      return new Response(JSON.stringify({ ok: false, error: `Gemini API error (${response.status}): ${errText}` }), {
        status: 502,
      });
    }

    const result = await response.json();

    if (result.promptFeedback?.blockReason) {
      return new Response(JSON.stringify({ ok: false, error: `Model declined to read this photo (${result.promptFeedback.blockReason})` }), {
        status: 422,
      });
    }

    const candidate = result.candidates?.[0];
    if (candidate?.finishReason && candidate.finishReason !== "STOP") {
      return new Response(JSON.stringify({ ok: false, error: `Model didn't complete a read (${candidate.finishReason})` }), {
        status: 422,
      });
    }

    const textBlock = candidate?.content?.parts?.[0]?.text;
    if (!textBlock) {
      return new Response(JSON.stringify({ ok: false, error: "No content in model response" }), { status: 502 });
    }

    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(textBlock);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "Model response wasn't valid JSON" }), { status: 502 });
    }

    // Enforced here, not just trusted from the model — even if isPsaSlabLabel
    // is false (or missing) but the model still populated card fields
    // alongside it, discard them rather than passing an inconsistent
    // response through to the client.
    const { sceneDescription: _sceneDescription, isPsaSlabLabel, ...fields } = raw;
    if (isPsaSlabLabel !== true) {
      return new Response(JSON.stringify({ ok: false, error: "Photo doesn't appear to show a PSA slab label" }), {
        status: 422,
      });
    }

    return new Response(JSON.stringify({ ok: true, fields }), { status: 200, headers: { "Content-Type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 500 });
  }
});
