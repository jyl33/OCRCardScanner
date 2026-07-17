import { CardRecord, ReadFailureKind } from "../engine";
import { getDatabase } from "./db";

export type QueueItemStatus = "processing" | "ready" | "confirmed" | "failed";

export interface QueueItem {
  id: string;
  imageUri: string;
  status: QueueItemStatus;
  record?: CardRecord;
  /** Immutable snapshot of the first OCR/cache read, set once in markReady — never touched by markConfirmed. */
  originalRecord?: CardRecord;
  /** Field keys the last successful Fix with AI call populated — powers the "AI-assisted" indicator. */
  aiFixedFields?: string[];
  errorKind?: ReadFailureKind;
  errorMessage?: string;
  createdAt: string;
}

interface QueueItemRow {
  id: string;
  image_uri: string;
  status: QueueItemStatus;
  record_json: string | null;
  original_record_json: string | null;
  ai_fixed_fields_json: string | null;
  error_kind: ReadFailureKind | null;
  error_message: string | null;
  created_at: string;
}

function rowToItem(row: QueueItemRow): QueueItem {
  return {
    id: row.id,
    imageUri: row.image_uri,
    status: row.status,
    record: row.record_json ? (JSON.parse(row.record_json) as CardRecord) : undefined,
    originalRecord: row.original_record_json ? (JSON.parse(row.original_record_json) as CardRecord) : undefined,
    aiFixedFields: row.ai_fixed_fields_json ? (JSON.parse(row.ai_fixed_fields_json) as string[]) : undefined,
    errorKind: row.error_kind ?? undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: row.created_at,
  };
}

/**
 * Durable queue for in-flight scans — separate from the permanent cert cache
 * (storage/certCache.ts). Survives app close/crash so a dealer mid-batch
 * never loses scanned-but-unconfirmed cards. Holds a transient photo URI per
 * item; that photo is never written to the cert cache, only this queue, and
 * the row is deleted once the item is confirmed or discarded.
 */
export interface CaptureQueueRepository {
  enqueue(id: string, imageUri: string): Promise<void>;
  markReady(id: string, record: CardRecord): Promise<void>;
  markFailed(id: string, kind: ReadFailureKind, message: string): Promise<void>;
  /** Reviewed and approved, but not yet exported — stays in the queue until a batch export commits it. */
  markConfirmed(id: string, record: CardRecord): Promise<void>;
  /** Reverts a confirmed card back to "ready" — record/original/AI-fixed tracking untouched, only status moves. */
  unconfirm(id: string): Promise<void>;
  /** Persist an in-progress edit (e.g. Fix with AI suggestions) without confirming — status and original_record_json are untouched. */
  updateRecord(id: string, record: CardRecord, aiFixedFields: string[]): Promise<void>;
  /** Retake: replace the photo in the same slot, resetting status to processing. */
  retake(id: string, imageUri: string): Promise<void>;
  remove(id: string): Promise<void>;
  removeMany(ids: string[]): Promise<void>;
  /** Oldest first — the order cards were captured in. */
  getAll(): Promise<QueueItem[]>;
}

export const sqliteCaptureQueue: CaptureQueueRepository = {
  async enqueue(id: string, imageUri: string): Promise<void> {
    const db = await getDatabase();
    await db.runAsync(
      "INSERT OR REPLACE INTO queue_items (id, image_uri, status, record_json, original_record_json, ai_fixed_fields_json, error_kind, error_message, created_at) VALUES (?, ?, 'processing', NULL, NULL, NULL, NULL, NULL, ?)",
      id,
      imageUri,
      new Date().toISOString()
    );
  },

  async markReady(id: string, record: CardRecord): Promise<void> {
    const db = await getDatabase();
    const json = JSON.stringify(record);
    await db.runAsync(
      "UPDATE queue_items SET status = 'ready', record_json = ?, original_record_json = ?, error_kind = NULL, error_message = NULL WHERE id = ?",
      json,
      json,
      id
    );
  },

  async markFailed(id: string, kind: ReadFailureKind, message: string): Promise<void> {
    const db = await getDatabase();
    await db.runAsync(
      "UPDATE queue_items SET status = 'failed', error_kind = ?, error_message = ? WHERE id = ?",
      kind,
      message,
      id
    );
  },

  async markConfirmed(id: string, record: CardRecord): Promise<void> {
    const db = await getDatabase();
    await db.runAsync("UPDATE queue_items SET status = 'confirmed', record_json = ? WHERE id = ?", JSON.stringify(record), id);
  },

  async unconfirm(id: string): Promise<void> {
    const db = await getDatabase();
    await db.runAsync("UPDATE queue_items SET status = 'ready' WHERE id = ?", id);
  },

  /** Persist an in-progress edit (e.g. Fix with AI suggestions) without confirming — status and original_record_json are untouched. */
  async updateRecord(id: string, record: CardRecord, aiFixedFields: string[]): Promise<void> {
    const db = await getDatabase();
    await db.runAsync(
      "UPDATE queue_items SET record_json = ?, ai_fixed_fields_json = ? WHERE id = ?",
      JSON.stringify(record),
      JSON.stringify(aiFixedFields),
      id
    );
  },

  async retake(id: string, imageUri: string): Promise<void> {
    const db = await getDatabase();
    await db.runAsync(
      "UPDATE queue_items SET image_uri = ?, status = 'processing', record_json = NULL, original_record_json = NULL, ai_fixed_fields_json = NULL, error_kind = NULL, error_message = NULL WHERE id = ?",
      imageUri,
      id
    );
  },

  async remove(id: string): Promise<void> {
    const db = await getDatabase();
    await db.runAsync("DELETE FROM queue_items WHERE id = ?", id);
  },

  async removeMany(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDatabase();
    await db.runAsync(`DELETE FROM queue_items WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
  },

  async getAll(): Promise<QueueItem[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<QueueItemRow>("SELECT * FROM queue_items ORDER BY created_at ASC");
    return rows.map(rowToItem);
  },
};
