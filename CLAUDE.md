# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This App Is

Standalone mobile app that reads PSA graded card slab labels (photo → OCR → structured record) and exports clean card data to wherever a dealer already works (CSV/clipboard, Google Sheets). Sibling project to `../CardScanner` (same developer/stack) but fully independent — no shared runtime dependency between the two. See `docs/brief.md` for the full product brief this project was built from.

## Governing architecture: Engine + Adapters

- **Engine** (`engine/`) — capture → OCR → normalize → emit a `CardRecord` (see `engine/schema.ts`). Knows nothing about UI or destinations. Must stay import-free of anything in `adapters/` or `app/`— this is what makes it extractable into a shared package later.
- **Adapters** (`adapters/`) — one per destination (CSV, Sheets, …), each mapping `CardRecord` → that destination's shape behind a common interface. Ship exactly one live adapter (Sheets) plus CSV/clipboard in v1. Do not add a new adapter without a real dealer need.
- **Storage** (`storage/`) — the permanent cert cache sits behind a repository interface (`getCert`/`putCert`), local-only (SQLite) in v1. Text records only, never images.

Do not let engine code import from adapters, storage backends, or app/UI. Do not let adapters talk to each other or bypass the `CardRecord` schema.

## The output contract

`engine/schema.ts` defines `CardRecord` — the one schema every adapter maps from. Every record carries `schemaVersion` (bump on any breaking shape/normalization change — the cache is meant to be permanent, so old records must remain migratable) and `grader: "PSA"` (kept explicit even though v1 is PSA-only). Treat changes to this file as the highest-care edit in the repo: confirm with the user before altering field shapes, since it's the seam every other layer depends on.

## Commands

```bash
# Start dev server (requires the dev client build below — expo-text-extractor is a native module, Expo Go will not work)
npx expo start --dev-client

# Prebuild + run on iOS (v1 targets iOS only)
npx expo run:ios

# Type check
npx tsc --noEmit
```

## Current status

Phase 0 accuracy spike (`spike/`) — evaluating on-device OCR (`expo-text-extractor`, Apple Vision on iOS) against real PSA label photos across label eras before building the engine. See `spike/README.md`. Nothing beyond the spike harness should be built until this reports and gets a go/no-go.

## Environment / setup notes

- **Dev client required.** `expo-text-extractor` is a native module — Expo Go cannot run it. Use `npx expo run:ios` (or an EAS dev-client build) instead of Expo Go.
- **Google Sheets adapter (future)** will need a Google Cloud project + OAuth client — not needed until that adapter is built (build order step 9 in the brief). Flag before touching OAuth config.

## Design constraints

- No image bytes ever enter the permanent cache — text records only. Transient photos (queue review) are a separate, non-cache concern.
- Human confirm/correct step before any export — no autonomous writes.
- Minimize PSA API calls — label OCR is the primary data source; the API is last-resort only.
- TypeScript strict.

## What to flag before doing

- Any change to `engine/schema.ts` (the output contract)
- Adding a new destination adapter
- Any native-module addition (dev-client rebuild implications)
- Google OAuth / Sheets API setup
