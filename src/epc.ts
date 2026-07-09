import type { UpnFields } from "./types";

/** Thrown when the fields cannot be expressed as a valid EPC payload. */
export class EpcError extends Error {}

// EPC069-12 limits.
const MAX_PAYLOAD_BYTES = 331;
const MIN_AMOUNT = 0.01;
const MAX_AMOUNT = 999999999.99;

/**
 * Build the EPC (SEPA Credit Transfer) QR payload from UPN fields.
 *
 * The layout follows the EPC069-12 spec, version 002: the reference goes into
 * the unstructured remittance line (which is what real banking apps expect for
 * Slovenian SI-model references).
 */
export function buildEpcPayload(fields: UpnFields): string {
  const name = fields.recipientName.trim().slice(0, 70);
  const iban = fields.recipientIban.replace(/\s+/g, "");
  if (iban.length < 5 || iban.length > 34) {
    throw new EpcError("The recipient IBAN in this code is not valid.");
  }
  if (fields.amount < MIN_AMOUNT || fields.amount > MAX_AMOUNT) {
    throw new EpcError("The invoice amount is outside the range an EPC QR code allows.");
  }

  // Unstructured remittance: prefer the reference, fall back to purpose text.
  const remittance = (fields.reference || fields.purposeText).trim().slice(0, 140);

  const lines = [
    "BCD", // Service tag
    "002", // Version
    "1", // Character set: 1 = UTF-8
    "SCT", // SEPA Credit Transfer
    "", // BIC (optional in version 002)
    name, // Beneficiary name
    iban, // Beneficiary IBAN
    formatAmount(fields.amount), // Amount, e.g. "EUR14.71"
    "", // Purpose code
    "", // Structured creditor reference (ISO 11649) — unused
  ];
  if (remittance) {
    lines.push(remittance); // Unstructured remittance
  }

  const payload = lines.join("\n");
  if (new TextEncoder().encode(payload).length > MAX_PAYLOAD_BYTES) {
    throw new EpcError("This invoice carries too much data to fit in an EPC QR code.");
  }
  return payload;
}

// "EUR14.71", "EUR14.7", "EUR14" — trailing zeros and dot are trimmed.
function formatAmount(amount: number): string {
  let s = amount.toFixed(2);
  if (s.includes(".")) {
    s = s.replace(/0+$/, "").replace(/\.$/, "");
  }
  return `EUR${s}`;
}
