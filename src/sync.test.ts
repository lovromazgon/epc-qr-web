import { describe, it, expect } from "vitest";
import { mergeIndexes, type InvoiceMeta } from "./sync";
import { newerDebtor } from "./settings";

function invoice(id: string, overrides: Partial<InvoiceMeta> = {}): InvoiceMeta {
  return {
    id,
    createdAt: 1000,
    upnRaw: "",
    fields: {
      payerName: "",
      payerStreet: "",
      payerCity: "",
      amount: 10,
      purposeCode: "",
      purposeText: "",
      dueDate: "",
      recipientIban: "",
      reference: "",
      recipientName: "",
      recipientStreet: "",
      recipientCity: "",
    },
    epcPayload: "",
    hash: `hash-${id}`,
    paidAt: null,
    ...overrides,
  };
}

function ids(invoices: InvoiceMeta[]): string[] {
  return invoices.map((i) => i.id).sort();
}

describe("mergeIndexes", () => {
  it("uploads all local invoices when Drive is empty", () => {
    const merged = mergeIndexes([invoice("a"), invoice("b")], [], { invoices: [], deleted: [] });
    expect(ids(merged.invoices)).toEqual(["a", "b"]);
    expect(merged.deleted).toEqual([]);
  });

  it("unions invoices from both sides", () => {
    const merged = mergeIndexes([invoice("a")], [], { invoices: [invoice("b")], deleted: [] });
    expect(ids(merged.invoices)).toEqual(["a", "b"]);
  });

  it("keeps the most recent edit of the same invoice", () => {
    const paidRemotely = invoice("a", { paidAt: 5000, updatedAt: 5000 });
    const merged = mergeIndexes([invoice("a")], [], { invoices: [paidRemotely], deleted: [] });
    expect(merged.invoices).toEqual([paidRemotely]);

    const unpaidLocally = invoice("a", { updatedAt: 6000 });
    const again = mergeIndexes([unpaidLocally], [], { invoices: [paidRemotely], deleted: [] });
    expect(again.invoices).toEqual([unpaidLocally]);
  });

  it("drops invoices deleted on either side", () => {
    const merged = mergeIndexes([invoice("a"), invoice("b")], ["a"], {
      invoices: [invoice("b"), invoice("c")],
      deleted: ["b"],
    });
    expect(ids(merged.invoices)).toEqual(["c"]);
    expect(merged.deleted.sort()).toEqual(["a", "b"]);
  });

  it("keeps the oldest copy of a code added on two devices", () => {
    const older = invoice("remote", { hash: "same", createdAt: 1000 });
    const newer = invoice("local", { hash: "same", createdAt: 2000 });
    const merged = mergeIndexes([newer], [], { invoices: [older], deleted: [] });
    expect(merged.invoices).toEqual([older]);
    expect(merged.deleted).toEqual(["local"]);
  });

  it("does not treat invoices without a hash as duplicates", () => {
    const merged = mergeIndexes([invoice("a", { hash: "" }), invoice("b", { hash: "" })], [], {
      invoices: [],
      deleted: [],
    });
    expect(ids(merged.invoices)).toEqual(["a", "b"]);
  });
});

describe("newerDebtor", () => {
  const d = (updatedAt: number) => ({ name: "n", iban: "i", bic: "b", updatedAt });

  it("keeps whichever side exists", () => {
    expect(newerDebtor(null, null)).toBeNull();
    expect(newerDebtor(d(1), null)).toEqual(d(1));
    expect(newerDebtor(null, d(2))).toEqual(d(2));
  });

  it("keeps the latest edit", () => {
    expect(newerDebtor(d(1), d(2))).toEqual(d(2));
    expect(newerDebtor(d(3), d(2))).toEqual(d(3));
  });
});
