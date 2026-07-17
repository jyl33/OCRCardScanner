# Project Brief — PSA Slab Scanner (standalone, source-agnostic)

*Paste this as the opening brief for the build. Read it fully, then propose a plan before writing code. Do not start coding until the output contract (below) is agreed and the Phase 0 spike has reported.*

---

## What we're building

A **standalone** mobile app that reads **PSA graded card slab labels** and drops clean, structured card data into **wherever the dealer already works** — Google Sheets, Excel, Airtable, etc. Photograph a slab → get a clean card record → send it to the dealer's existing system.

Two reasons this is standalone and source-agnostic (not a CardScanner feature):
1. **Meet dealers in their existing workflow.** Most won't switch off their spreadsheet — but they'll happily scan a slab and watch a row appear in the sheet they already use.
2. **Cost avoidance.** PSA removed its free API tier; cert lookups now cost money. Reading the label gets the descriptive data with no API call.

This is a separate project/repo from CardScanner. Same developer and stack, so mirror CardScanner's conventions for consistency — but the two apps are independent, and the **core engine is designed to be extractable into a shared package later** (possibly consumed by CardScanner down the road).

---

## The governing principle: Engine + Adapters

This is the most important architectural decision. Build in two clearly separated layers:

- **Core engine (the moat).** Capture → OCR → normalize → emit a **clean structured card record**. The engine knows *nothing* about destinations, UI, or CardScanner. Self-contained module, no coupling, built once, extractable later.
- **Destination adapters (thin, swappable).** Each destination (CSV, Sheets, Airtable, Excel, …) is a small adapter behind a **common interface**, mapping from the one card-record schema to that destination. **Ship exactly ONE live adapter in v1.** Add others only when a real paying dealer needs one.
- **Keep destination auth/credentials behind the adapter interface, not hardcoded in app code.** The Sheets adapter needs Google OAuth; hold its tokens/config behind the adapter boundary so that when a second authenticated destination appears (e.g. Airtable), you extend one consistent "connected accounts" notion instead of bolting on a second bespoke auth path. Keep it clean — don't build an auth framework, just don't hardcode.

**How "works with everything" is true on day one without building N integrations:** the universal destination is **CSV / clipboard export**. Every tool on the list imports CSV. So a clean CSV/paste output makes the app technically compatible with all of them immediately, zero integrations. That's the honest v1 multi-source story.

---

## Design the OUTPUT CONTRACT first (before any other code)

Define the **clean structured card record** the engine emits — exact fields and normalized formats — *before* building capture, adapters, or anything else. Every current and future adapter maps from this single schema. Nail it and adding Airtable later is an afternoon; skip it and every new destination is a rewrite.

At minimum the record should carry: cert number, grade, year, set/brand, player/subject, card number, variety/parallel, qualifiers, plus metadata (read-method, confidence, timestamp). Propose the schema and confirm it before proceeding.

**Two fields that are cheap now and expensive to retrofit — include them from the start:**
- **`schemaVersion`** — stamp every record with a version. The contract *will* evolve (new fields, changed normalization), and the cache is designed to be permanent. Versioned records let you migrate old cached data instead of wiping the cache. This is the single most important future-proofing field, because it protects the one thing that's meant to live forever.
- **`grader` (= `"PSA"` for v1)** — make the grader explicit on the record even though v1 is PSA-only. Adding BGS/SGC/CGC later then becomes *data*, not a schema change.

---

## Scope

**In scope (v1):**
- Reading **PSA** slab labels only.
- The engine: capture → OCR → normalize → emit the card record.
- Capture → **human confirm/correct** → export flow.
- Permanent **local cache** (cert data is immutable — one read per cert, ever).
- **CSV / clipboard export** (universal destination) + **one Google Sheets adapter** (the single live integration).

**Explicitly OUT of scope:**
- **Raw/ungraded card recognition from a photo** — that's a full CV project; not this. Buy, don't build, if ever needed.
- Other graders (BGS/SGC/CGC) — PSA only for v1; design so they *could* be added, don't build them.
- **Additional destination adapters** (Airtable, Excel API, eBay, etc.) — deferred until a paying dealer justifies one. CSV covers them in the meantime.
- Autonomous data commits or payouts — a human always confirms before export.
- **Shared cloud cache / cloud sync / multi-device accounts — v2.** Local-only cache for v1, built behind a swappable repository interface so the shared version drops in later without a rewrite (see Storage).

---

## Architecture — the fallback chain

Resolve each scan cheapest/fastest first: barcode-class speed when possible, OCR robustness when not, near-zero API cost throughout.

1. **Local cache / DB first.** This is the **on-device local store** (see Storage below), not a cloud DB. Seen this cert before? Return instantly. No scan, no network, no API. The cache builds itself as the dealer scans.
2. **Barcode (if present/readable).** Encodes the cert number only. Use it to key the record — but do NOT call the PSA API for descriptive data; get that from the label via step 3.
3. **On-device OCR** (Apple Vision / ML Kit via an Expo-compatible approach — evaluate current options). Reads the full label locally: fast, free, offline. The workhorse.
4. **Cloud multimodal read (last resort).** For labels on-device OCR can't parse confidently, send the image to a multimodal model that returns structured JSON. Costs money + network — fall-through only.
5. **PSA API (rare).** Only for PSA-side data not on the label (e.g. verification). Every call costs money — exceptional use only.

**Offline-first matters:** used at card shows with bad wifi. On-device + local cache must cover the common path with no connectivity.

---

## Processing queue & pipeline hooks (build the hooks now, full UX later)

The full batch-capture UX — rapid capture → background processing → review/confirm screen — is a later version. But these five properties are **architectural**, not cosmetic, and must be true from the start so the queue UI drops on later without a refactor:

- **Async, per-item reads.** The engine's read call is asynchronous and operates on a single captured item. A queue can then wrap it and process items in the background/concurrently. No synchronous "capture blocks until result" coupling.
- **Stable card identity through the pipeline.** Every captured item gets a unique ID at capture time and carries it through OCR → normalize → result. Results may resolve **out of order** (a cache hit finishes before a cloud read); the ID guarantees each result reconciles to the correct card. Mismatching data to the wrong card is a cardinal correctness failure in an inventory tool — the stable ID prevents it.
- **Durable queue state.** The queue persists across app close/crash. A dealer who scanned 40 cards and lost them will never trust the app again. (Local persistence; kept separate from the permanent cert cache.)
- **Transient photo, NOT persisted to the cache.** Each queued item holds its captured photo through the review/confirm lifecycle (needed for the review screen and for re-taking failures), then the photo is **discarded on commit**. The photo never enters the permanent cert cache — the text-only rule still governs the durable store. Photo = transient queue asset; record = durable cache entry. Keep the transient photo at high-enough resolution to identify the physical card at review time.
- **Failure taxonomy: retryable vs. needs-user-action.** Distinguish **transient** failures (cloud timeout, no connectivity → auto-retry silently, especially when wifi returns) from **permanent** ones (unreadable/blurry photo → surface for user re-take). A network blip must not be presented to the user as a failure; only ask for action when a genuine re-take is required. Re-takes replace the photo **in the same queue slot** (preserving the card's identity/position), not as a new entry.

---

## The normalization layer (where the real work is)

Raw OCR text is not clean data. The engine must:
- Normalize set/brand formatting (keep "Topps Chrome" vs "Topps Update" distinct — don't collapse — but standardize casing/spacing).
- Normalize player/subject names.
- Handle **PSA label format variation across eras** — layouts have changed over the years; older slabs read differently.
- Emit against the agreed output contract, with a **confidence signal** so low-confidence reads surface for human correction instead of committing silently.

---

## Storage

- **Local-first, on-device** (e.g. SQLite) for the immutable cert cache. This *is* the "cache/DB" referenced in the fallback chain — offline, no cloud account required for v1.
- **Store the structured text record ONLY — never images in the DB.** Card records are tiny (a few hundred bytes each), so even hundreds of thousands of cards are a few hundred MB — storage is a non-issue at text scale. Images are 1–5MB each and would balloon the DB by orders of magnitude. Capture the photo, run OCR, persist the extracted record, and **do not store the image** in the DB. If a thumbnail is ever needed, keep a file reference on disk — never the image bytes in the DB.
- **Persist to the durable app directory (Documents / persistent), NOT the temporary/caches directory.** iOS may purge files in the caches directory under storage pressure; the cert cache must survive that. Putting it in the wrong directory means the cache can silently vanish.
- **Put the cache behind a repository interface** (`getCert` / `putCert`), so the storage backend is swappable without rearchitecting — exactly like the destination adapters. Local-only in v1.

### v2 (design for it now, don't build it): shared cloud cache
Because cert data is immutable and identical for every dealer, one dealer's read can serve all dealers. A future shared cloud cache — checked before any OCR — makes reads compound across the user base and becomes a real data-asset moat. **Do not build this in v1.** Just keep the repository interface clean enough that a shared backend can slot in behind it later without touching the engine.

---

## Guardrails / constraints

- **Human-in-the-loop before any export/write.** Always show the parsed record and let the dealer correct it first.
- **Minimize PSA API calls** — label OCR for descriptive data; API is last resort.
- **Cache immutable cert data permanently** — one read per cert.
- **Keep the engine decoupled** — no dependency on any specific destination or on app UI, so it stays reusable/extractable.
- **TypeScript strict**; mirror CardScanner conventions. Set up a fresh `CLAUDE.md` for this project.
- Ask before adding heavy dependencies or changing build config; flag any native-module → dev-build requirement and the Google OAuth setup early.

---

## Phase 0 — Accuracy spike (DO THIS FIRST, after the output contract)

Biggest unknown: **how well on-device OCR reads real PSA labels across eras** — it determines how often we fall through to the paid cloud read, which shapes everything.

Build a minimal harness that:
1. Takes a set of PSA label images (I'll provide real slabs spanning different label eras).
2. Runs them through the chosen on-device OCR path.
3. Outputs per image: raw text, parsed fields, pass/fail vs. truth.
4. Reports overall read-accuracy and which formats/fields fail most.

**Deliver the result and STOP for a go/no-go before building the full pipeline.**

---

## Build order (after contract + spike)

1. **Output contract** (the card-record schema) — agree first.
2. **Phase 0 accuracy spike** — go/no-go.
3. Engine: capture → on-device OCR → normalize → emit record.
4. Confirm/correct UX.
5. Local cache (offline-first, immutable).
6. **CSV / clipboard export** (universal destination).
7. Barcode fast-path.
8. Cloud multimodal fallback.
9. **Google Sheets adapter** (one live integration — flag the OAuth work).
10. PSA API only where truly required.

---

## v1 acceptance criteria

- Standalone app. Photograph a PSA slab → accurate, structured, editable card data in a couple of seconds, offline, for the common case.
- Output lands via **CSV/clipboard** AND into a connected **Google Sheet**.
- **Zero PSA API calls** for a standard label read.
- No record exported without a human confirm step.
- Re-scanning a seen cert is an instant local cache hit.
- The **engine is a self-contained module** with no destination/UI coupling — cleanly extractable later.

---

## How I want you to work

- **Propose a plan and confirm before writing code.**
- **Define and confirm the output contract first.** Then run **Phase 0** and wait for go/no-go.
- Keep the engine cleanly separated from adapters and UI throughout.
- Surface build-config / native-module / Google OAuth decisions early rather than assuming.
- Fresh `CLAUDE.md`; mirror CardScanner conventions for consistency.

---

## Decisions confirmed in kickoff conversation

- **Platform for v1: iOS only.** Apple Vision (via `expo-text-extractor`) is the Phase 0 OCR candidate — ML Kit / Android deferred until iOS proves out.
- **Output contract field naming: camelCase.** CardScanner's DB types use snake_case, but this schema is meant to be portable/extractable, so camelCase was chosen deliberately over matching CardScanner.
- **Sample slab images** for the Phase 0 spike are dropped directly into `spike/samples/` in this repo.

## Phase 0 spike result (2026-07-07): GO

20 real PSA slab photos, 1983–2026, spanning label eras. On-device OCR (`expo-text-extractor`,
Apple Vision) read 19/20 essentially perfectly, zero network calls. The one failure
(`2020-panini-select-neon-purple-pulsar-anthony-edwards`) was a wide in-hand display photo
where the label occupied a small fraction of the frame, not a fundamental OCR limit — the
architecture's cloud-fallback step already covers this case. Two near-misses (`NM-MT` OCR'd
as `"NM - MT"`, `RK.Auto` as `"RK. AUTO"`) are normalization work, not OCR failures.

**Output contract change from this result:** `category` (sport) dropped from `CardRecord`
entirely — it never appears as literal text on any PSA label across all 20 samples/eras
tested, so it cannot be honestly populated by OCR. If sport ever becomes a required field,
it needs to be derived downstream (e.g. from brand/subject lookup), not read from the label —
that's a deferred v2 decision, not something to build speculatively now.

**Capture-flow note for later:** label text size in the frame matters more than raw OCR
engine choice — the one failure was a framing/resolution problem, not an engine problem.
Worth guiding users to fill the frame with the label (or auto-cropping to it) when the real
capture UX gets built.
