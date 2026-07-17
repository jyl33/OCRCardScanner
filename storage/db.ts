import * as SQLite from "expo-sqlite";

const DATABASE_NAME = "certcache.db";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openDatabase();
  }
  return dbPromise;
}

async function openDatabase(): Promise<SQLite.SQLiteDatabase> {
  // No directory override: expo-sqlite's default resolves to Documents/SQLite
  // on iOS (verified against the native module source), not the caches
  // directory — required per the brief, since caches can be purged under
  // storage pressure and this cache is meant to be permanent.
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
  await db.execAsync("CREATE TABLE IF NOT EXISTS certs (cert_number TEXT PRIMARY KEY NOT NULL, record TEXT NOT NULL);");
  // Small non-sensitive key/value settings store (e.g. target Sheet ID).
  // Sensitive values (OAuth tokens) go through expo-secure-store instead —
  // see adapters/googleAuth.ts.
  await db.execAsync("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);");
  // Durable capture queue — deliberately a separate table from certs. The
  // queue holds transient in-flight items (including a photo URI) and is
  // cleared as items are confirmed; certs is the permanent record store.
  // See storage/captureQueue.ts.
  await db.execAsync(
    "CREATE TABLE IF NOT EXISTS queue_items (" +
      "id TEXT PRIMARY KEY NOT NULL, " +
      "image_uri TEXT NOT NULL, " +
      "status TEXT NOT NULL, " +
      "record_json TEXT, " +
      "error_kind TEXT, " +
      "error_message TEXT, " +
      "created_at TEXT NOT NULL" +
      ");"
  );
  // Migration: immutable baseline of the first OCR/cache read, set once in
  // markReady and never touched by markConfirmed — lets debugLog diff what
  // was originally read against what the dealer confirmed. SQLite has no
  // ADD COLUMN IF NOT EXISTS, so this runs unconditionally and swallows the
  // "duplicate column" error on every run after the first.
  try {
    await db.execAsync("ALTER TABLE queue_items ADD COLUMN original_record_json TEXT;");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("duplicate column name")) throw err;
  }
  // Migration: which field keys the last successful Fix with AI call
  // populated — powers the "AI-assisted" indicator in Queue/Review. Set by
  // updateRecord, cleared by retake (new photo, stale suggestions no longer
  // apply); untouched by markConfirmed.
  try {
    await db.execAsync("ALTER TABLE queue_items ADD COLUMN ai_fixed_fields_json TEXT;");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("duplicate column name")) throw err;
  }
  return db;
}
