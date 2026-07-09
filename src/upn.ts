import type { UpnFields } from "./types";

/** Thrown when the decoded text is not a usable UPN payment code. */
export class UpnParseError extends Error {}

// Field positions in the UPN QR record (0-based, newline separated).
// See the UPN QR standard; index 0 is always the literal "UPNQR".
const IDX = {
  leading: 0,
  payerName: 5,
  payerStreet: 6,
  payerCity: 7,
  amountCents: 8,
  purposeCode: 11,
  purposeText: 12,
  dueDate: 13,
  recipientIban: 14,
  reference: 15,
  recipientName: 16,
  recipientStreet: 17,
  recipientCity: 18,
} as const;

/**
 * Parse decoded UPN QR text into structured fields.
 *
 * Throws {@link UpnParseError} with a user-facing message when the code is not
 * a UPN code, is malformed, or describes an invoice with no fixed amount.
 */
export function parseUpn(raw: string): UpnFields {
  const list = raw.replace(/\r/g, "").split("\n");

  if (list[IDX.leading] !== "UPNQR") {
    throw new UpnParseError("This QR code is not a Slovenian UPN payment code.");
  }
  // Need at least through the recipient city field to be a real UPN record.
  if (list.length <= IDX.recipientCity) {
    throw new UpnParseError("This QR code is not a valid UPN code (missing fields).");
  }

  const field = (i: number): string => (list[i] ?? "").trim();

  const cents = Number.parseInt(field(IDX.amountCents), 10);
  if (!Number.isFinite(cents) || cents <= 0) {
    throw new UpnParseError(
      "This invoice has no amount. Codes where the payer fills in the amount themselves are not supported.",
    );
  }
  const amount = cents / 100;

  const recipientIban = field(IDX.recipientIban).replace(/\s+/g, "");
  const recipientName = field(IDX.recipientName);
  if (!recipientIban || !recipientName) {
    throw new UpnParseError("This UPN code is missing the recipient's IBAN or name.");
  }

  return {
    payerName: field(IDX.payerName),
    payerStreet: field(IDX.payerStreet),
    payerCity: field(IDX.payerCity),
    amount,
    purposeCode: field(IDX.purposeCode),
    purposeText: field(IDX.purposeText),
    dueDate: field(IDX.dueDate),
    recipientIban,
    reference: formatReference(field(IDX.reference)),
    recipientName,
    recipientStreet: field(IDX.recipientStreet),
    recipientCity: field(IDX.recipientCity),
  };
}

// Slovenian references are "SI" + 2-digit model + the reference itself.
// Insert a space after the 4-char prefix for readability (e.g. "SI12 1033...").
function formatReference(ref: string): string {
  return ref.length > 4 ? `${ref.slice(0, 4)} ${ref.slice(4)}` : ref;
}
