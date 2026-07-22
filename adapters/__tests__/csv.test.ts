import { CardRecord } from "../../engine";
import { recordsToCsv } from "../csv";

function record(overrides: Partial<CardRecord>): CardRecord {
  return {
    schemaVersion: 1,
    grader: "PSA",
    certNumber: "12345678",
    grade: "10",
    gradeLabel: "GEM MT",
    year: "1990",
    brand: "Fleer",
    subject: "Larry Bird",
    cardNumber: "8",
    meta: { readMethod: "on-device-ocr", confidence: 1, timestamp: "2026-01-01T00:00:00.000Z" },
    ...overrides,
  };
}

describe("recordsToCsv", () => {
  it("returns just the header for an empty list", () => {
    expect(recordsToCsv([])).toBe("Cert Number,Grade,Grade Label,Year,Brand,Subject,Card Number,Variety");
  });

  it("writes one row per record with optional fields blank when absent", () => {
    const csv = recordsToCsv([record({ cardNumber: undefined, variety: undefined })]);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("12345678,10,GEM MT,1990,FLEER,LARRY BIRD,,");
  });

  it("quotes and escapes fields containing commas, quotes, or newlines", () => {
    const csv = recordsToCsv([record({ variety: 'Chinese New Year, "Emerald"' })]);
    const lines = csv.split("\n");
    expect(lines[1]).toContain('"CHINESE NEW YEAR, ""EMERALD"""');
  });
});
