import { describe, it, expect } from "vitest";
import { buildEpcPayload, EpcError } from "./epc";
import type { UpnFields } from "./types";

function fields(overrides: Partial<UpnFields> = {}): UpnFields {
  return {
    payerName: "JANEZ NOVAK",
    payerStreet: "",
    payerCity: "",
    amount: 14.71,
    purposeCode: "OTHR",
    purposeText: "Plačilo računa",
    dueDate: "",
    recipientIban: "SI56020360253863406",
    reference: "SI121033842574531",
    recipientName: "SNAGA D.O.O.",
    recipientStreet: "",
    recipientCity: "",
    ...overrides,
  };
}

describe("buildEpcPayload", () => {
  it("produces the canonical EPC069-12 v002 layout", () => {
    expect(buildEpcPayload(fields())).toBe(
      [
        "BCD",
        "002",
        "1",
        "SCT",
        "",
        "SNAGA D.O.O.",
        "SI56020360253863406",
        "EUR14.71",
        "",
        "",
        "SI121033842574531",
      ].join("\n"),
    );
  });

  it("keeps the reference free of display formatting (no spaces leak in)", () => {
    expect(buildEpcPayload(fields()).split("\n").at(-1)).toBe("SI121033842574531");
  });

  it("trims trailing zeros from the amount", () => {
    expect(buildEpcPayload(fields({ amount: 14.7 })).split("\n")[7]).toBe("EUR14.7");
    expect(buildEpcPayload(fields({ amount: 14 })).split("\n")[7]).toBe("EUR14");
  });

  it("falls back to the purpose text when there is no reference", () => {
    const payload = buildEpcPayload(fields({ reference: "" }));
    expect(payload.split("\n").at(-1)).toBe("Plačilo računa");
  });

  it("rejects an invalid IBAN", () => {
    expect(() => buildEpcPayload(fields({ recipientIban: "SI5" }))).toThrow(EpcError);
  });

  it("keeps Slovenian characters intact", () => {
    const payload = buildEpcPayload(fields({ recipientName: "PODJETJE ČŠŽ D.O.O." }));
    expect(payload).toContain("PODJETJE ČŠŽ D.O.O.");
  });
});
