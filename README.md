# UPN → EPC QR

A small, fully client-side web app at [qr.mazgon.dev](https://qr.mazgon.dev)
that turns a **Slovenian UPN QR code** (from a screenshot, photo, or PDF) into an **EPC / SEPA QR code** you can scan with Revolut,
Wise, N26, Bunq and other EU banking apps.

- **Nothing leaves your device unless you turn on sync.** Files are scanned in
  the browser and stored locally in IndexedDB. There is no backend, and no
  request goes to a third party unless you turn on sync.
- **Optional Google Drive sync** keeps the same list on every computer you sign
  in on. See below.
- Pick one or more images or PDFs, get a list of your converted codes (newest first),
  open one to see the EPC QR, the original image, and the full invoice details.
- Delete individual codes or clear everything.

## How it works

1. PDFs are rendered page by page with `pdfjs-dist` (bundled locally, loaded only
   for PDFs) until a page with a QR is found; that page is kept as the invoice
   image.
2. `zxing-wasm` (the zxing-cpp decoder compiled to WebAssembly, bundled locally)
   decodes the QR from the image — it handles dense, low-resolution codes with no
   quiet zone, which real UPN codes often are. UPN codes are ISO-8859-2 (Latin-2)
   encoded, so the raw bytes are decoded with `TextDecoder('iso-8859-2')` to keep
   Slovenian characters (č, š, ž) intact.
3. The 20-field UPN record is parsed (`src/upn.ts`).
4. An EPC069-12 v002 payload is built (`src/epc.ts`) — the reference goes into
   the unstructured remittance line, which is what banking apps expect.
5. `qrcode` renders the EPC QR (error-correction level M).

Invoices with **no fixed amount** (payer-entered) are rejected, as are files
with no QR or a non-UPN QR.

## Google Drive sync

Click **Sync with Google Drive** and sign in. The app then stores its data in
your Drive's hidden *app data* folder (scope `drive.appdata`): it can only see
files it created, and nothing shows up in your Drive file list. Codes already
on the device are uploaded on first connect, and codes from Drive are
downloaded. After that, every change syncs, and the app syncs again whenever
you come back to the tab.

- **What is stored:** `index.json` with every invoice's decoded data (names,
  IBANs, amounts, references, paid state) and one file per original image.
- **Sign-in lasts about an hour.** Browser-only apps get no refresh token, so
  after that the app shows *Sign in to sync*. Changes made meanwhile are kept
  locally and synced on the next sign-in.
- **Disconnect** stops syncing on that device only. Data stays on the device and
  in Drive. To delete the Drive copy: Google Drive → Settings → Manage apps →
  *qr.mazgon.dev* → Options → *Delete hidden app data*. To revoke access everywhere:
  https://myaccount.google.com/permissions.
- Two devices editing in the same second can lose one of the edits; see the
  `ponytail:` notes in `src/sync.ts`.

The OAuth client ID is in `src/drive.ts`. It only works on the origins listed
in its Google Cloud client (`http://localhost:5173` and `https://qr.mazgon.dev`).
A fork needs its own client: a Google Cloud project with the Drive API enabled,
an External consent screen with yourself as a test user, and a *Web
application* OAuth client whose authorized JavaScript origins list your site.

## Develop

```bash
npm install
npm run dev      # local dev server
npm test         # unit tests (parser, EPC builder, sync merge)
npm run test:e2e # browser flow, including sync against a fake Drive
npm run build    # type-check + production build into dist/
```

> Camera-less by design — it only reads image and PDF files. The WASM decoder
> and IndexedDB require a secure context, so use `localhost` or `https://`.
