import { describe, it, expect } from "vitest";
import { buildPain001 } from "./pain001";
import type { InvoiceRecord } from "./types";

function invoice(overrides: Partial<InvoiceRecord["fields"]> = {}): InvoiceRecord {
  return {
    fields: {
      payerName: "",
      payerStreet: "",
      payerCity: "",
      amount: 14.71,
      purposeCode: "OTHR",
      purposeText: "Plačilo računa",
      dueDate: "",
      recipientIban: "SI56 0203 6025 3863 406",
      reference: "SI121033842574531",
      recipientName: "ŠNAGA & SINOVI D.O.O.",
      recipientStreet: "",
      recipientCity: "",
      ...overrides,
    },
  } as InvoiceRecord;
}

const debtor = { name: "Lovro Mazgon", iban: "AT60 2011 1844 7256 8200", bic: "GIBAATWWXXX" };
const now = new Date(2026, 11, 10, 12, 0, 0);

describe("buildPain001", () => {
  it("writes one transfer per invoice with matching count and sum", () => {
    const out = buildPain001([invoice(), invoice({ amount: 0.1 }), invoice({ amount: 0.2 })], debtor, now);
    expect(out.match(/<CdtTrfTxInf>/g)).toHaveLength(3);
    expect(out.match(/<NbOfTxs>3<\/NbOfTxs>/g)).toHaveLength(2);
    expect(out.match(/<CtrlSum>15.01<\/CtrlSum>/g)).toHaveLength(2); // cents add up exactly
    expect(out).toContain("<ReqdExctnDt>2026-12-10</ReqdExctnDt>");
    expect(out).toContain("<IBAN>AT602011184472568200</IBAN>");
  });

  it("strips spaces and diacritics and escapes XML", () => {
    const out = buildPain001([invoice()], debtor, now);
    expect(out).toContain("<IBAN>SI56020360253863406</IBAN>");
    expect(out).toContain("<Nm>SNAGA &#38; SINOVI D.O.O.</Nm>");
    expect(out).toContain("<Ustrd>SI121033842574531</Ustrd>");
  });

  it("falls back to the purpose text without a reference", () => {
    expect(buildPain001([invoice({ reference: "" })], debtor, now)).toContain("<Ustrd>Placilo racuna</Ustrd>");
  });

  it("rejects an empty list", () => {
    expect(() => buildPain001([], debtor, now)).toThrow();
  });
});
