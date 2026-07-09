import type { InvoiceRecord } from "./types";

const DB_NAME = "upn-epc-qr";
const STORE = "invoices";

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

export function deleteInvoice(id: string): Promise<undefined> {
  return run("readwrite", (s) => s.delete(id));
}

export function clearAllInvoices(): Promise<undefined> {
  return run("readwrite", (s) => s.clear());
}

/** All invoices, newest first. */
export async function getAllInvoices(): Promise<InvoiceRecord[]> {
  const all = await run<InvoiceRecord[]>("readonly", (s) => s.getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
