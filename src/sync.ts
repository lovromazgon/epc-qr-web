// Two-way sync between IndexedDB and a Google Drive app folder holding
// index.json (every invoice minus its image, plus deleted ids) and one
// img-<id> file per invoice image. IndexedDB stays the working copy, so the
// app still works offline and while signed out; each sync merges both sides.
import type { InvoiceRecord } from "./types";
import { createFile, deleteFile, downloadFile, listFiles, updateFile } from "./drive";
import { loadDebtor, newerDebtor, saveDebtor, type StoredDebtor } from "./settings";
import {
  deleteInvoice,
  forgetDeletes,
  getAllInvoices,
  getInvoice,
  pendingDeletes,
  putInvoice,
} from "./store";

/** An invoice as kept in the Drive index: everything except the image. */
export type InvoiceMeta = Omit<InvoiceRecord, "imageBlob">;

/** Contents of index.json. */
export interface SyncIndex {
  invoices: InvoiceMeta[];
  /**
   * Ids deleted on any device, so other devices drop them instead of
   * uploading them again.
   * ponytail: kept forever (~40 bytes each); prune old ones if it ever grows.
   */
  deleted: string[];
}

const INDEX_FILE = "index.json";
const SETTINGS_FILE = "settings.json";

function imageFile(id: string): string {
  return `img-${id}`;
}

function stamp(invoice: InvoiceMeta): number {
  return invoice.updatedAt ?? invoice.createdAt;
}

function toMeta({ imageBlob: _, ...meta }: InvoiceRecord): InvoiceMeta {
  return meta;
}

/**
 * Merges both sides: union of invoices, the latest edit wins, and anything
 * deleted on either side stays deleted. With an empty remote this is just the
 * local data, which is how a device's existing codes reach Drive on first
 * connect.
 */
export function mergeIndexes(local: InvoiceMeta[], localDeleted: string[], remote: SyncIndex): SyncIndex {
  const deleted = new Set([...remote.deleted, ...localDeleted]);
  const byId = new Map<string, InvoiceMeta>();
  for (const invoice of [...remote.invoices, ...local]) {
    if (deleted.has(invoice.id)) continue;
    const seen = byId.get(invoice.id);
    if (seen === undefined || stamp(invoice) > stamp(seen)) byId.set(invoice.id, invoice);
  }

  // The same code added on two devices gets two ids; keep the oldest.
  const oldestFirst = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const hashes = new Set<string>();
  for (const invoice of oldestFirst) {
    // Records stored before dedup existed may have no hash.
    if (invoice.hash === undefined || invoice.hash === "") continue;
    if (hashes.has(invoice.hash)) {
      byId.delete(invoice.id);
      deleted.add(invoice.id);
    }
    hashes.add(invoice.hash);
  }
  return { invoices: [...byId.values()], deleted: [...deleted] };
}

let running: Promise<boolean> | undefined;
let rerun = false;

/** Receives a short description of the step a sync is on. */
export type SyncProgress = (step: string) => void;

/**
 * Syncs with Drive. Resolves to true when local data changed. A call made
 * while a sync is running queues one more pass instead of overlapping.
 */
export function syncWithDrive(progress: SyncProgress = () => {}): Promise<boolean> {
  if (running !== undefined) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let changed = false;
    try {
      do {
        rerun = false;
        changed = (await syncOnce(progress)) || changed;
      } while (rerun);
    } finally {
      running = undefined;
    }
    return changed;
  })();
  return running;
}

// ponytail: last writer wins on index.json. Two devices syncing in the same
// second can drop each other's changes; local data re-merges on the next sync,
// except a delete, which can come back.
async function syncOnce(progress: SyncProgress): Promise<boolean> {
  progress("Checking Google Drive…");
  const files = await listFiles();
  const indexId = files.get(INDEX_FILE);
  const remote: Partial<SyncIndex> =
    indexId === undefined ? {} : JSON.parse(await (await downloadFile(indexId)).text());
  const local = await getAllInvoices();
  const merged = mergeIndexes(local.map(toMeta), pendingDeletes(), {
    invoices: remote.invoices ?? [],
    deleted: remote.deleted ?? [],
  });
  const mergedIds = new Set(merged.invoices.map((invoice) => invoice.id));
  await syncSettings(files.get(SETTINGS_FILE));

  // Push. Images go first so other devices never see an entry without one.
  const toUpload = local.filter((invoice) => mergedIds.has(invoice.id) && !files.has(imageFile(invoice.id)));
  for (const [i, invoice] of toUpload.entries()) {
    progress(`Uploading ${invoice.fields.recipientName} to Google Drive (${i + 1} of ${toUpload.length})…`);
    await createFile(imageFile(invoice.id), invoice.imageBlob);
  }
  progress("Saving the list to Google Drive…");
  const index = new Blob([JSON.stringify(merged)], { type: "application/json" });
  if (indexId === undefined) await createFile(INDEX_FILE, index);
  else await updateFile(indexId, index);
  for (const id of merged.deleted) {
    const fileId = files.get(imageFile(id));
    if (fileId !== undefined) await deleteFile(fileId);
  }

  // Pull. Deletions go first so a kept duplicate can take over its hash.
  let changed = false;
  for (const invoice of local) {
    if (!mergedIds.has(invoice.id)) {
      await deleteInvoice(invoice.id);
      changed = true;
    }
  }
  for (const meta of merged.invoices) {
    // Re-read: the user may have edited or deleted it while this sync ran.
    const current = await getInvoice(meta.id);
    if (current !== undefined) {
      if (stamp(meta) > stamp(current)) {
        await putInvoice({ ...meta, imageBlob: current.imageBlob });
        changed = true;
      }
      continue;
    }
    const fileId = files.get(imageFile(meta.id));
    // Images upload before the index, so a missing one is rare; retry next sync.
    if (fileId === undefined || pendingDeletes().includes(meta.id)) continue;
    progress(`Downloading ${meta.fields.recipientName} from Google Drive…`);
    await putInvoice({ ...meta, imageBlob: await downloadFile(fileId) });
    changed = true;
  }
  forgetDeletes(merged.deleted);
  return changed;
}

/** Keeps the payer details (for the bank export) the same on every device. */
async function syncSettings(fileId: string | undefined): Promise<void> {
  const local = loadDebtor();
  const remote: StoredDebtor | null =
    fileId === undefined ? null : JSON.parse(await (await downloadFile(fileId)).text());
  const winner = newerDebtor(local, remote);
  if (winner === null) return;
  if (winner !== local) saveDebtor(winner);
  if (winner === remote) return;
  const blob = new Blob([JSON.stringify(winner)], { type: "application/json" });
  if (fileId === undefined) await createFile(SETTINGS_FILE, blob);
  else await updateFile(fileId, blob);
}
