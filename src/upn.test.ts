import { describe, it, expect } from "vitest";
import { parseUpn, UpnParseError } from "./upn";

// A well-formed UPN record (20 fields). Field 8 is the amount in cents.
function sampleFields(overrides: Record<number, string> = {}): string {
  const fields = [
    "UPNQR", // 0 leading
    "", // 1 payer IBAN
    "", // 2 deposit
    "", // 3 withdrawal
    "", // 4 payer reference
    "JANEZ NOVAK", // 5 payer name
    "DUNAJSKA CESTA 1", // 6 payer street
    "1000 LJUBLJANA", // 7 payer city
    "00000001471", // 8 amount (cents) -> 14.71
    "", // 9 payment date
    "", // 10 urgent
    "OTHR", // 11 purpose code
    "Plačilo računa", // 12 purpose text
    "17.04.2026", // 13 due date
    "SI56020360253863406", // 14 recipient IBAN
    "SI121033842574531", // 15 reference
    "SNAGA D.O.O.", // 16 recipient name
    "POVŠETOVA ULICA 6", // 17 recipient street
    "1000 LJUBLJANA", // 18 recipient city
    "201", // 19 control sum
  ];
  for (const [i, v] of Object.entries(overrides)) fields[Number(i)] = v;
  return fields.join("\n");
}

describe("parseUpn", () => {
  it("extracts the recipient, amount and reference", () => {
    const f = parseUpn(sampleFields());
    expect(f.recipientName).toBe("SNAGA D.O.O.");
    expect(f.recipientIban).toBe("SI56020360253863406");
    expect(f.amount).toBeCloseTo(14.71);
    // Stored verbatim (no display space) so it isn't mutated in the EPC payload.
    expect(f.reference).toBe("SI121033842574531");
    expect(f.purposeText).toBe("Plačilo računa");
    expect(f.dueDate).toBe("17.04.2026");
    expect(f.payerName).toBe("JANEZ NOVAK");
  });

  it("tolerates carriage returns", () => {
    const f = parseUpn(sampleFields().replace(/\n/g, "\r\n"));
    expect(f.recipientName).toBe("SNAGA D.O.O.");
  });

  it("rejects non-UPN codes", () => {
    expect(() => parseUpn("https://example.com")).toThrow(UpnParseError);
  });

  it("rejects codes with no amount", () => {
    expect(() => parseUpn(sampleFields({ 8: "" }))).toThrow(/no amount/i);
    expect(() => parseUpn(sampleFields({ 8: "0" }))).toThrow(/no amount/i);
  });

  it("rejects codes missing the recipient", () => {
    expect(() => parseUpn(sampleFields({ 16: "" }))).toThrow(/recipient/i);
  });

  it("rejects truncated records", () => {
    expect(() => parseUpn("UPNQR\n\n\n")).toThrow(UpnParseError);
  });
});
