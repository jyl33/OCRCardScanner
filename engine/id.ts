/** Assigned at capture time by the caller and carried through the whole read pipeline. */
export function generateCardId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
