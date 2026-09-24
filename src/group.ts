import type { InvoiceRecord } from "./types";

/** Which date the invoice list is grouped and sorted by. */
export type GroupBy = "created" | "paid" | "due";

export interface InvoiceGroup {
  label: string;
  invoices: InvoiceRecord[];
}

const monthYear = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });

/** Parses a UPN due date (DD.MM.YYYY) to local midnight in epoch millis. */
export function parseDueDate(dueDate: string): number | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(dueDate);
  if (match === null) return null;
  return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1])).getTime();
}

/** The date an invoice is grouped by, or null when it has none. */
export function groupDate(invoice: InvoiceRecord, by: GroupBy): number | null {
  if (by === "created") return invoice.createdAt;
  if (by === "paid") return invoice.paidAt;
  return parseDueDate(invoice.fields.dueDate);
}

/**
 * Groups invoices by month of the chosen date, newest first. Invoices without
 * that date get a group of their own: "Unpaid" first, "No due date" last.
 */
export function groupInvoices(invoices: InvoiceRecord[], by: GroupBy): InvoiceGroup[] {
  const dated = invoices
    .flatMap((invoice) => {
      const date = groupDate(invoice, by);
      return date === null ? [] : [{ invoice, date }];
    })
    .sort((a, b) => b.date - a.date || b.invoice.createdAt - a.invoice.createdAt);
  const undated = invoices
    .filter((invoice) => groupDate(invoice, by) === null)
    .sort((a, b) => b.createdAt - a.createdAt);

  const groups: InvoiceGroup[] = [];
  for (const { invoice, date } of dated) {
    const label = monthYear.format(date);
    const last = groups.at(-1);
    if (last?.label === label) last.invoices.push(invoice);
    else groups.push({ label, invoices: [invoice] });
  }
  if (undated.length === 0) return groups;
  if (by === "paid") return [{ label: "Unpaid", invoices: undated }, ...groups];
  return [...groups, { label: "No due date", invoices: undated }];
}
