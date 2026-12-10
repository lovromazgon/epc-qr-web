import type { Debtor } from "./pain001";

/** The payer's details plus when they were last edited, so sync keeps the newest. */
export interface StoredDebtor extends Debtor {
  updatedAt: number;
}

const KEY = "upn-epc-qr:debtor";

export function loadDebtor(): StoredDebtor | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

export function saveDebtor(debtor: StoredDebtor): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(debtor));
  } catch {
    // Not remembered on this device; the dialog just asks again.
  }
}

/** The newer of two copies of the payer details, or whichever exists. */
export function newerDebtor(a: StoredDebtor | null, b: StoredDebtor | null): StoredDebtor | null {
  if (a === null || b === null) return a ?? b;
  return b.updatedAt > a.updatedAt ? b : a;
}
