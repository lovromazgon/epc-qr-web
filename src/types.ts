/** Fields extracted from a Slovenian UPN QR code that we care about. */
export interface UpnFields {
  payerName: string;
  payerStreet: string;
  payerCity: string;
  /** Amount in EUR, always > 0 (zero-amount invoices are rejected upstream). */
  amount: number;
  purposeCode: string;
  purposeText: string;
  /** Payment deadline as printed on the code (DD.MM.YYYY) or "". */
  dueDate: string;
  recipientIban: string;
  reference: string;
  recipientName: string;
  recipientStreet: string;
  recipientCity: string;
}

/** One stored invoice: the original image plus everything derived from it. */
export interface InvoiceRecord {
  id: string;
  /** Epoch millis when the user added it. */
  createdAt: number;
  /** The original uploaded image, stored verbatim. */
  imageBlob: Blob;
  /** Raw decoded UPN text (newline separated). */
  upnRaw: string;
  fields: UpnFields;
  /** Pre-built EPC payload; the QR image is rendered from this on view. */
  epcPayload: string;
  /** SHA-256 of the decoded UPN text, used to skip duplicate uploads. */
  hash: string;
  /** Epoch millis when marked paid, or null while unpaid. */
  paidAt: number | null;
  /** Epoch millis of the last edit; sync keeps the newest. Unset until edited. */
  updatedAt?: number;
}
