export const money = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
});

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function formatDateTime(ms: number): string {
  return dateTime.format(new Date(ms));
}

/** Group an IBAN into blocks of four for readability. */
export function formatIban(iban: string): string {
  return iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Display-only formatting for a Slovenian reference: "SI" + 2-digit model +
 * the reference, shown with a space after the 4-char prefix (e.g.
 * "SI12 1033..."). Never apply this to the value used in the EPC payload.
 */
export function formatReference(ref: string): string {
  return ref.length > 4 ? `${ref.slice(0, 4)} ${ref.slice(4)}` : ref;
}
