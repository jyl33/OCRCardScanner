-- Run once in the Supabase SQL Editor for the debug/tracking project.
-- Backs supabase/functions/log-debug-export — a best-effort log of every
-- card any beta tester exports, regardless of which dealer spreadsheet/tab
-- it went to. Read the data via the Supabase dashboard's Table Editor or
-- SQL Editor.

create table debug_exports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  tab_name text,
  cert_number text,
  grade text,
  grade_label text,
  year text,
  brand text,
  subject text,
  card_number text,
  variety text,
  qualifiers text[],
  confidence numeric,
  read_method text,
  raw_text text,
  photo_url text
);

-- The app (adapters/debugLog.ts) never talks to this table directly anymore
-- — it calls the log-debug-export Edge Function, which writes here using
-- the service role key (server-side only, bypasses RLS entirely). So RLS
-- can just stay fully locked down: no policies for anon/authenticated at
-- all, meaning even a leaked anon key can't read, write, or delete
-- anything here directly.
alter table debug_exports enable row level security;

-- Historical note: an earlier version of this table briefly ran with RLS
-- disabled, and before that with a `to public with check (true)` insert
-- policy that mysteriously never took effect (PostgREST kept returning a
-- 42501 "violates row-level security policy" error despite the policy
-- being correctly registered per pg_policies — never root-caused, same
-- unexplained behavior recurred on storage.objects). Moving the actual
-- writes server-side (Edge Function) sidestepped needing to solve that.

-- storage.objects (the debug-photos bucket) hit the identical unexplained
-- RLS rejection and, unlike this table, can't be altered directly (owned
-- by Supabase's supabase_storage_admin role) — 42501: must be owner of
-- table objects. The Edge Function bypasses this the same way, via the
-- service role key, so no client-side storage policy was ever resolved.

-- Migration: original-vs-corrected field tracking.
-- Paired with storage/captureQueue.ts's original_record_json column — lets
-- later SQL diff what OCR/cache produced against what the dealer confirmed,
-- without a precomputed score (see engine/schema.ts's variety doc comment
-- for why this codebase avoids guessing a taxonomy early).
-- NOTE: where read_method = 'cache', original_* reflects a previously
-- cached (already-trusted) record, not a fresh OCR read — filter those out
-- when measuring true OCR accuracy.
alter table debug_exports
  add column original_cert_number text,
  add column original_grade text,
  add column original_grade_label text,
  add column original_year text,
  add column original_brand text,
  add column original_subject text,
  add column original_card_number text,
  add column original_variety text;
