import { readCard } from "../engine";
import { sqliteCaptureQueue } from "../storage/captureQueue";
import { sqliteCertCache } from "../storage/certCache";

/**
 * Runs a single queue item through the engine and persists the outcome.
 * Fire-and-forget from the caller's perspective — the camera/queue UI reads
 * updated status back out of storage (or a passed-in callback) rather than
 * awaiting this directly, so multiple items can process concurrently while
 * capture keeps going. This is app-level glue, not engine code — the engine
 * itself stays storage-agnostic per the brief's architecture.
 */
export async function runQueueItem(id: string, imageUri: string, onSettled?: () => void): Promise<void> {
  const outcome = await readCard({ id, imageUri });

  if (outcome.status === "error") {
    await sqliteCaptureQueue.markFailed(id, outcome.kind, outcome.message);
    onSettled?.();
    return;
  }

  // Same cache-hit swap as the old single-capture flow: a known cert returns
  // the trusted stored record instead of the fresh (possibly lower-confidence) read.
  const cached = await sqliteCertCache.getCert(outcome.record.certNumber);
  const record = cached
    ? { ...cached, meta: { ...cached.meta, readMethod: "cache" as const, timestamp: new Date().toISOString() } }
    : outcome.record;

  await sqliteCaptureQueue.markReady(id, record);
  onSettled?.();
}
