import { CardRecord } from "../engine";

/**
 * Human-readable names of required-ish fields that came back empty. Excludes
 * cardNumber/variety — those are legitimately absent on plenty of real cards,
 * so flagging them would be a false-positive warning, not a real gap.
 */
export function getMissingFields(record: CardRecord): string[] {
  const missing: string[] = [];
  if (!record.certNumber) missing.push("Cert Number");
  if (!record.grade) missing.push("Grade");
  if (!record.gradeLabel) missing.push("Grade Label");
  if (!record.year) missing.push("Year");
  if (!record.brand) missing.push("Brand");
  if (!record.subject) missing.push("Subject");
  return missing;
}
