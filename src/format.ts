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
