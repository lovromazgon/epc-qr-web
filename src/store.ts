import type { InvoiceRecord } from "./types";

const DB_NAME = "upn-epc-qr";
const STORE = "invoices";
const DELETED_KEY = "upn-epc-qr:deleted";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      const store = db.objectStoreNames.contains(STORE)
        ? req.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: "id" });
      if (!store.indexNames.contains("createdAt")) {
        store.createIndex("createdAt", "createdAt");
      }
      if (!store.indexNames.contains("hash")) {
        store.createIndex("hash", "hash", { unique: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        tx.oncomplete = () => {
          resolve(req.result);
          db.close();
        };
        tx.onerror = () => {
          reject(tx.error);
          db.close();
        };
      }),
  );
}

export function addInvoice(rec: InvoiceRecord): Promise<IDBValidKey> {
  return run("readwrite", (s) => s.add(rec));
}

export function getInvoice(id: string): Promise<InvoiceRecord | undefined> {
  return run("readonly", (s) => s.get(id));
}

export function getInvoiceByHash(hash: string): Promise<InvoiceRecord | undefined> {
  return run("readonly", (s) => s.index("hash").get(hash));
}

export function putInvoice(rec: InvoiceRecord): Promise<IDBValidKey> {
  return run("readwrite", (s) => s.put(rec));
}

export async function deleteInvoice(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
  trackDeletes([id]);
}

export async function clearAllInvoices(): Promise<void> {
  const ids = await run("readonly", (s) => s.getAllKeys());
  await run("readwrite", (s) => s.clear());
  trackDeletes(ids.map(String));
}

/** Ids deleted on this device that Google Drive sync has not pushed yet. */
export function pendingDeletes(): string[] {
  return JSON.parse(localStorage.getItem(DELETED_KEY) ?? "[]");
}

/** Drops ids from the pending list once sync has pushed them. */
export function forgetDeletes(ids: string[]): void {
  const pushed = new Set(ids);
  localStorage.setItem(DELETED_KEY, JSON.stringify(pendingDeletes().filter((id) => !pushed.has(id))));
}

function trackDeletes(ids: string[]): void {
  localStorage.setItem(DELETED_KEY, JSON.stringify([...pendingDeletes(), ...ids]));
}

/** All invoices, newest first. */
export async function getAllInvoices(): Promise<InvoiceRecord[]> {
  const all = await run<InvoiceRecord[]>("readonly", (s) => s.getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
