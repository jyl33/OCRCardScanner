import { CardRecord } from "../engine";
import { getDatabase } from "./db";

/**
 * The permanent cert cache, behind a repository interface so the backend is
 * swappable (e.g. a future shared cloud cache) without touching the engine
 * or UI. Local-only in v1 — see docs/brief.md.
 */
export interface CertCacheRepository {
  getCert(certNumber: string): Promise<CardRecord | null>;
  putCert(record: CardRecord): Promise<void>;
  deleteCert(certNumber: string): Promise<void>;
  /** Most recently confirmed first. */
  getAllCerts(): Promise<CardRecord[]>;
}

export const sqliteCertCache: CertCacheRepository = {
  async getCert(certNumber: string): Promise<CardRecord | null> {
    if (!certNumber) return null;
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ record: string }>("SELECT record FROM certs WHERE cert_number = ?", certNumber);
    // schemaVersion is stamped on every stored record specifically so a future
    // schema change can migrate old rows here instead of wiping the cache.
    // Nothing to migrate yet — schemaVersion has only ever been 1.
    return row ? (JSON.parse(row.record) as CardRecord) : null;
  },

  async putCert(record: CardRecord): Promise<void> {
    if (!record.certNumber) return;
    const db = await getDatabase();
    await db.runAsync("INSERT OR REPLACE INTO certs (cert_number, record) VALUES (?, ?)", record.certNumber, JSON.stringify(record));
  },

  async deleteCert(certNumber: string): Promise<void> {
    const db = await getDatabase();
    await db.runAsync("DELETE FROM certs WHERE cert_number = ?", certNumber);
  },

  async getAllCerts(): Promise<CardRecord[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ record: string }>("SELECT record FROM certs");
    const records = rows.map((row) => JSON.parse(row.record) as CardRecord);
    records.sort((a, b) => b.meta.timestamp.localeCompare(a.meta.timestamp));
    return records;
  },
};
