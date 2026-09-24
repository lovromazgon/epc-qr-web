import { describe, it, expect } from "vitest";
import { groupInvoices, parseDueDate } from "./group";
import type { InvoiceRecord } from "./types";

function day(year: number, month: number, date: number): number {
  return new Date(year, month - 1, date).getTime();
}

function invoice(id: string, createdAt: number, paidAt: number | null = null, dueDate = ""): InvoiceRecord {
  return {
    id,
    createdAt,
    paidAt,
    imageBlob: new Blob(),
    upnRaw: "",
    epcPayload: "",
    hash: id,
    fields: {
      payerName: "",
      payerStreet: "",
      payerCity: "",
      amount: 1,
      purposeCode: "",
      purposeText: "",
      dueDate,
      recipientIban: "",
      reference: "",
      recipientName: "",
      recipientStreet: "",
      recipientCity: "",
    },
  };
}

function shape(groups: ReturnType<typeof groupInvoices>): [string, string[]][] {
  return groups.map((g) => [g.label, g.invoices.map((i) => i.id)]);
}

const invoices = [
  invoice("a", day(2026, 8, 3), day(2026, 9, 20), "15.10.2026"),
  invoice("b", day(2026, 9, 1), null, "30.09.2026"),
  invoice("c", day(2026, 9, 10), day(2026, 9, 12)),
  invoice("d", day(2026, 8, 25), null, "01.10.2026"),
];

describe("groupInvoices", () => {
  it("groups by month added, newest first", () => {
    expect(shape(groupInvoices(invoices, "created"))).toEqual([
      ["September 2026", ["c", "b"]],
      ["August 2026", ["d", "a"]],
    ]);
  });

  it("puts unpaid first, then groups by month paid", () => {
    expect(shape(groupInvoices(invoices, "paid"))).toEqual([
      ["Unpaid", ["b", "d"]],
      ["September 2026", ["a", "c"]],
    ]);
  });

  it("groups by due month and puts invoices without a due date last", () => {
    expect(shape(groupInvoices(invoices, "due"))).toEqual([
      ["October 2026", ["a", "d"]],
      ["September 2026", ["b"]],
      ["No due date", ["c"]],
    ]);
  });
});

describe("parseDueDate", () => {
  it("parses DD.MM.YYYY and rejects anything else", () => {
    expect(parseDueDate("17.04.2026")).toBe(day(2026, 4, 17));
    expect(parseDueDate("")).toBeNull();
    expect(parseDueDate("2026-04-17")).toBeNull();
  });
});
