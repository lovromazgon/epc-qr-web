import "./styles.css";
import type { InvoiceRecord, UpnFields } from "./types";
import { scanQrFromFile, ScanError } from "./scan";
import { parseUpn, UpnParseError } from "./upn";
import { buildEpcPayload, EpcError } from "./epc";
import { renderEpcQr } from "./qr";
import {
  addInvoice,
  clearAllInvoices,
  deleteInvoice,
  getAllInvoices,
  getInvoice,
  getInvoiceByHash,
  putInvoice,
} from "./store";
import { formatDateTime, formatIban, formatReference, money } from "./format";

type View = { name: "list" } | { name: "detail"; id: string } | { name: "pay" };

const app = document.getElementById("app") as HTMLDivElement;
let view: View = { name: "list" };
let banner: { kind: "error" | "info"; text: string } | null = null;
let busy = false;
let objectUrls: string[] = [];

// ---- small DOM helper -------------------------------------------------------

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: className, ...rest } = props;
  if (className) el.className = className;
  Object.assign(el, rest);
  for (const c of children) {
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

function resetObjectUrls(): void {
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls = [];
}

function trackObjectUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  objectUrls.push(url);
  return url;
}

// ---- navigation / rendering -------------------------------------------------

function navigate(next: View): void {
  view = next;
  banner = null;
  render();
}

async function render(): Promise<void> {
  resetObjectUrls();
  app.replaceChildren(renderHeader());
  if (banner) app.append(renderBanner(banner));

  if (view.name === "list") {
    app.append(await renderList());
  } else if (view.name === "pay") {
    app.append(await renderPayView());
  } else {
    app.append(await renderDetail(view.id));
  }
}

function renderHeader(): HTMLElement {
  return h(
    "header",
    { class: "app-header" },
    h("div", { class: "brand" }, h("span", { class: "logo" }, "🧾"), h("h1", {}, "UPN → EPC")),
    h(
      "p",
      { class: "tagline" },
      "Convert Slovenian UPN codes to EPC (SEPA) QR codes. Everything stays on your device.",
    ),
  );
}

function renderBanner(b: NonNullable<typeof banner>): HTMLElement {
  return h(
    "div",
    { class: `banner banner-${b.kind}`, role: "status" },
    h("span", {}, b.text),
    h("button", { class: "banner-close", title: "Dismiss", onclick: () => { banner = null; render(); } }, "✕"),
  );
}

// ---- list view --------------------------------------------------------------

async function renderList(): Promise<HTMLElement> {
  const invoices = await getAllInvoices();
  // Unpaid first, then newest first within each group.
  invoices.sort((a, b) => Number(!!a.paidAt) - Number(!!b.paidAt) || b.createdAt - a.createdAt);
  const unpaidCount = invoices.filter((i) => !i.paidAt).length;
  const section = h("section", { class: "list-view" });

  const actions = h("div", { class: "toolbar-actions" });
  if (unpaidCount > 0) {
    actions.append(
      h("button", { class: "btn btn-primary", onclick: () => navigate({ name: "pay" }) },
        `Review & pay (${unpaidCount})`),
    );
  }
  if (invoices.length > 0) {
    actions.append(h("button", { class: "btn btn-ghost btn-danger", onclick: onClearAll }, "Delete all"));
  }
  section.append(h("div", { class: "toolbar" }, makeAddButton(), actions));

  if (invoices.length === 0) {
    section.append(
      h(
        "div",
        { class: "empty" },
        h("div", { class: "empty-icon" }, "📷"),
        h("p", { class: "empty-title" }, "No codes yet"),
        h("p", { class: "empty-hint" }, "Add a screenshot or photo of a UPN QR code to get started."),
      ),
    );
    return section;
  }

  const list = h("ul", { class: "invoice-list" });
  for (const inv of invoices) {
    list.append(renderListItem(inv));
  }
  section.append(list);
  return section;
}

function renderListItem(inv: InvoiceRecord): HTMLElement {
  const open = () => navigate({ name: "detail", id: inv.id });
  const paid = !!inv.paidAt;
  return h(
    "li",
    { class: `invoice-item${paid ? " paid" : ""}`, tabIndex: 0, onclick: open, onkeydown: (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
    } },
    makeTick(inv),
    h(
      "div",
      { class: "invoice-main" },
      h("span", { class: "invoice-recipient" }, inv.fields.recipientName),
      h("span", { class: "invoice-date" }, formatDateTime(inv.createdAt)),
    ),
    h(
      "div",
      { class: "invoice-side" },
      h("span", { class: "invoice-amount" }, money.format(inv.fields.amount)),
      h(
        "button",
        {
          class: "icon-btn",
          title: "Delete",
          onclick: (e: MouseEvent) => { e.stopPropagation(); void onDelete(inv); },
        },
        "🗑",
      ),
    ),
  );
}

function makeTick(inv: InvoiceRecord): HTMLElement {
  const paid = !!inv.paidAt;
  return h(
    "button",
    {
      class: `tick${paid ? " tick-paid" : ""}`,
      title: paid ? "Mark as unpaid" : "Mark as paid",
      onclick: (e: MouseEvent) => { e.stopPropagation(); void setPaid(inv, !paid); },
    },
    "✓",
  );
}

// ---- detail view ------------------------------------------------------------

async function renderDetail(id: string): Promise<HTMLElement> {
  const inv = await getInvoice(id);
  const section = h("section", { class: "detail-view" });
  section.append(
    h("button", { class: "btn btn-ghost back-btn", onclick: () => navigate({ name: "list" }) }, "← Back"),
  );

  if (!inv) {
    section.append(h("p", { class: "empty-title" }, "This code no longer exists."));
    return section;
  }

  const paid = !!inv.paidAt;
  if (paid) {
    section.append(h("div", { class: "paid-badge" }, `✓ Paid · ${formatDateTime(inv.paidAt!)}`));
  }

  const originalImg = h("img", {
    class: "original-image",
    alt: "Original upload",
    src: trackObjectUrl(inv.imageBlob),
  });

  section.append(
    h(
      "div",
      { class: "qr-panels" },
      h("figure", { class: "panel" }, makeEpcImg(inv), h("figcaption", {}, "EPC QR — scan with your bank app")),
      h("figure", { class: "panel" }, originalImg, h("figcaption", {}, "Original upload")),
    ),
    renderFields(inv.fields),
    h("div", { class: "detail-actions" },
      h("button", { class: `btn ${paid ? "btn-ghost" : "btn-primary"}`, onclick: () => void setPaid(inv, !paid) },
        paid ? "Mark as unpaid" : "Mark as paid"),
      h("button", { class: "btn btn-ghost btn-danger", onclick: () => void onDelete(inv, true) }, "Delete this code"),
    ),
  );
  return section;
}

function makeEpcImg(inv: InvoiceRecord): HTMLImageElement {
  const img = h("img", { class: "qr-image", alt: "EPC QR code" });
  renderEpcQr(inv.epcPayload)
    .then((url) => { img.src = url; })
    .catch(() => { img.replaceWith(h("p", { class: "qr-error" }, "Could not render the EPC QR code.")); });
  return img;
}

function renderFields(f: UpnFields): HTMLElement {
  const rows: [string, string][] = [];
  const add = (label: string, value: string) => { if (value) rows.push([label, value]); };

  add("Recipient", f.recipientName);
  add("Recipient IBAN", formatIban(f.recipientIban));
  add("Recipient address", [f.recipientStreet, f.recipientCity].filter(Boolean).join(", "));
  add("Amount", money.format(f.amount));
  add("Reference", formatReference(f.reference));
  add("Purpose code", f.purposeCode);
  add("Purpose", f.purposeText);
  add("Due date", f.dueDate);
  add("Payer", f.payerName);
  add("Payer address", [f.payerStreet, f.payerCity].filter(Boolean).join(", "));

  const dl = h("dl", { class: "fields" });
  for (const [label, value] of rows) {
    dl.append(h("dt", {}, label), h("dd", {}, value));
  }
  return h("section", { class: "fields-card" }, h("h2", {}, "Invoice details"), dl);
}

// ---- pay session view -------------------------------------------------------

async function renderPayView(): Promise<HTMLElement> {
  const unpaid = (await getAllInvoices())
    .filter((i) => !i.paidAt)
    .sort((a, b) => a.createdAt - b.createdAt); // oldest first — pay in the order added

  const section = h("section", { class: "pay-view" });
  section.append(
    h("button", { class: "btn btn-ghost back-btn", onclick: () => navigate({ name: "list" }) }, "← Back"),
  );

  if (unpaid.length === 0) {
    section.append(
      h("div", { class: "empty" },
        h("div", { class: "empty-icon" }, "🎉"),
        h("p", { class: "empty-title" }, "All caught up"),
        h("p", { class: "empty-hint" }, "Nothing left to pay."),
      ),
    );
    return section;
  }

  const total = unpaid.reduce((sum, i) => sum + i.fields.amount, 0);
  section.append(
    h("div", { class: "pay-head" },
      h("h2", {}, `${unpaid.length} to pay`),
      h("span", { class: "pay-total" }, money.format(total)),
    ),
  );

  const list = h("div", { class: "pay-list" });
  for (const inv of unpaid) list.append(renderPayCard(inv));
  section.append(list);
  return section;
}

function renderPayCard(inv: InvoiceRecord): HTMLElement {
  return h("article", { class: "pay-card" },
    h("div", { class: "pay-card-head" },
      h("span", { class: "pay-card-recipient" }, inv.fields.recipientName),
      h("span", { class: "invoice-amount" }, money.format(inv.fields.amount)),
    ),
    inv.fields.reference
      ? h("div", { class: "pay-card-ref" }, formatReference(inv.fields.reference))
      : document.createComment("no-ref"),
    h("div", { class: "qr-panels" },
      h("figure", { class: "panel" }, makeEpcImg(inv), h("figcaption", {}, "EPC QR — scan to pay")),
      h("figure", { class: "panel" },
        h("img", { class: "original-image", alt: "Original upload", src: trackObjectUrl(inv.imageBlob) }),
        h("figcaption", {}, "Original"),
      ),
    ),
    h("button", { class: "btn btn-primary pay-card-done", onclick: () => void setPaid(inv, true) }, "✓ Mark as paid"),
  );
}

async function setPaid(inv: InvoiceRecord, paid: boolean): Promise<void> {
  await putInvoice({ ...inv, paidAt: paid ? Date.now() : null });
  await render();
}

// ---- add / delete actions ---------------------------------------------------

function makeAddButton(): HTMLElement {
  const input = h("input", {
    type: "file",
    accept: "image/*",
    multiple: true,
    hidden: true,
    onchange: () => {
      // Snapshot into an array before clearing the input: `input.files` is a
      // live FileList that `input.value = ""` empties, and handleFiles yields
      // (await) before it reads them.
      const files = input.files ? Array.from(input.files) : [];
      input.value = "";
      if (files.length) void handleFiles(files);
    },
  });
  const button = h(
    "button",
    { class: "btn btn-primary", disabled: busy, onclick: () => input.click() },
    busy ? "Scanning…" : "Add QR code",
  );
  return h("div", { class: "add-wrap" }, button, input);
}

async function handleFiles(files: File[]): Promise<void> {
  busy = true;
  await render();

  let added = 0;
  let duplicates = 0;
  const failures: string[] = [];
  for (const file of files) {
    try {
      if (await importFile(file)) added += 1;
      else duplicates += 1;
    } catch (err) {
      failures.push(describeError(file.name, err, files.length > 1));
    }
  }

  busy = false;
  banner = summarize(added, duplicates, failures, files.length);
  await render();
}

/** Returns true when a new invoice was added, false when it was a duplicate. */
async function importFile(file: File): Promise<boolean> {
  const raw = await scanQrFromFile(file);
  const fields = parseUpn(raw);
  const epcPayload = buildEpcPayload(fields);
  const hash = await sha256Hex(raw);
  if (await getInvoiceByHash(hash)) return false;

  const record: InvoiceRecord = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    imageBlob: file,
    upnRaw: raw,
    fields,
    epcPayload,
    hash,
    paidAt: null,
  };
  await addInvoice(record);
  return true;
}

function summarize(
  added: number,
  duplicates: number,
  failures: string[],
  total: number,
): NonNullable<typeof banner> {
  if (total === 1) {
    if (failures.length) return { kind: "error", text: failures[0] };
    if (duplicates) return { kind: "info", text: "This code is already in your list." };
    return { kind: "info", text: "Added 1 code." };
  }
  const parts: string[] = [];
  if (added) parts.push(`Added ${added}`);
  if (duplicates) parts.push(`${duplicates} already in your list`);
  if (failures.length) parts.push(`${failures.length} skipped: ${failures.join("  •  ")}`);
  return { kind: failures.length ? "error" : "info", text: parts.join("  •  ") };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function describeError(fileName: string, err: unknown, withName: boolean): string {
  let msg = "Something went wrong.";
  if (err instanceof ScanError || err instanceof UpnParseError || err instanceof EpcError) {
    msg = err.message;
  } else if (err instanceof Error) {
    msg = err.message;
  }
  return withName ? `${fileName}: ${msg}` : msg;
}

async function onDelete(inv: InvoiceRecord, fromDetail = false): Promise<void> {
  if (!confirm(`Delete the code for ${inv.fields.recipientName}?`)) return;
  await deleteInvoice(inv.id);
  if (fromDetail) navigate({ name: "list" });
  else await render();
}

async function onClearAll(): Promise<void> {
  if (!confirm("Delete all stored codes? This cannot be undone.")) return;
  await clearAllInvoices();
  await render();
}

// ---- boot -------------------------------------------------------------------

// Backfill hashes for invoices stored before dedup existed, so they participate
// in duplicate detection. A hash collision (a pre-existing duplicate) just skips
// that record rather than aborting.
async function backfillHashes(): Promise<void> {
  for (const inv of await getAllInvoices()) {
    if (inv.hash) continue;
    try {
      await putInvoice({ ...inv, hash: await sha256Hex(inv.upnRaw) });
    } catch {
      // Leave it un-hashed; not worth failing startup over.
    }
  }
}

void backfillHashes().then(render);
