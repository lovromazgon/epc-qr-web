// End-to-end smoke test: builds are served by `vite preview`, then a headless
// Chromium uploads a fixture UPN QR and checks the full flow — list item,
// detail view, EPC QR image, and parsed fields — and then Google Drive sync
// between two devices against a fake Drive. Run with `npm run test:e2e`.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "upn-sample.png");
const pdfFixture = join(here, "fixtures", "upn-sample.pdf");

function startPreview() {
  return new Promise((resolve, reject) => {
    const proc = spawn("npm", ["run", "preview", "--", "--port", "4188"], {
      cwd: join(here, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onData = (buf) => {
      const m = /http:\/\/localhost:(\d+)/.exec(buf.toString());
      if (m) resolve({ proc, url: `http://localhost:${m[1]}/` });
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    setTimeout(() => reject(new Error("preview server did not start")), 15000);
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

// ---- Google Drive sync, against fakes -------------------------------------

// Stands in for the Google sign-in library: grants a token without a popup.
const FAKE_GIS = `window.google = { accounts: { oauth2: {
  initTokenClient: (config) => ({
    requestAccessToken: () => setTimeout(() => config.callback({ access_token: "fake-token", expires_in: 3600 })),
  }),
  hasGrantedAllScopes: () => true,
} } };`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE",
};

// In-memory Drive appDataFolder implementing the few v3 calls the app makes.
function fakeDrive() {
  const files = new Map(); // id -> { name, type, body: Buffer }
  let nextId = 1;
  async function handle(route) {
    const req = route.request();
    const u = new URL(req.url());
    const reply = (status, body = "", type = "application/json") =>
      route.fulfill({ status, headers: { ...CORS, "Content-Type": type }, body });
    if (req.method() === "OPTIONS") return reply(204);
    if (req.headers()["authorization"] !== "Bearer fake-token") return reply(401);
    const id = /\/files\/([^/]+)$/.exec(u.pathname)?.[1];

    if (req.method() === "GET" && id === undefined) {
      const list = [...files].map(([fileId, f]) => ({ id: fileId, name: f.name }));
      return reply(200, JSON.stringify({ files: list }));
    }
    if (req.method() === "GET") {
      const file = files.get(id);
      return file ? reply(200, file.body, file.type) : reply(404);
    }
    if (req.method() === "POST") {
      // multipart/related: a JSON metadata part, then the media part.
      const boundary = /boundary=(.+)$/.exec(req.headers()["content-type"])[1];
      const [meta, media] = req.postDataBuffer().toString("latin1").split(`--${boundary}`).slice(1, 3)
        .map((part) => {
          const split = part.indexOf("\r\n\r\n");
          return {
            type: /Content-Type: ([^;\r]+)/.exec(part.slice(0, split))[1],
            body: Buffer.from(part.slice(split + 4, -2), "latin1"),
          };
        });
      const { name, parents } = JSON.parse(meta.body.toString());
      if (parents?.[0] !== "appDataFolder") return reply(400);
      files.set(String(nextId), { name, type: media.type, body: media.body });
      return reply(200, JSON.stringify({ id: String(nextId++) }));
    }
    if (req.method() === "PATCH") {
      files.get(id).body = req.postDataBuffer();
      return reply(200, "{}");
    }
    if (req.method() === "DELETE") return reply(files.delete(id) ? 204 : 404);
    return reply(405);
  }
  return { files, handle };
}

// Two browser contexts are two devices sharing one Google account.
async function testDriveSync(browser, url) {
  const drive = fakeDrive();
  async function device() {
    const context = await browser.newContext();
    await context.route("https://accounts.google.com/gsi/client", (route) =>
      route.fulfill({ contentType: "text/javascript", body: FAKE_GIS }));
    await context.route("https://www.googleapis.com/**", drive.handle);
    const page = await context.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(url);
    return page;
  }
  const synced = (page) =>
    page.locator(".sync-bar:has-text('Synced with Google Drive')").waitFor({ timeout: 10000 });

  console.log("\nDrive sync:");
  const laptop = await device();
  await laptop.setInputFiles('input[type="file"]', fixture);
  await laptop.locator(".invoice-item").first().waitFor({ timeout: 10000 });
  assert(drive.files.size === 0, "nothing reaches Drive before connecting");

  await laptop.locator("button:has-text('Sync with Google Drive')").click();
  await synced(laptop);
  const names = [...drive.files.values()].map((f) => f.name);
  assert(
    names.includes("index.json") && names.some((n) => n.startsWith("img-")),
    "connecting uploads the existing local code and its image",
  );
  const secondTab = await laptop.context().newPage();
  await secondTab.goto(url);
  await synced(secondTab);
  assert(true, "a new tab reuses the sign-in");
  await secondTab.close();

  const phone = await device();
  await phone.locator("button:has-text('Sync with Google Drive')").click();
  await phone.locator(".invoice-item").first().waitFor({ timeout: 10000 });
  assert(
    (await phone.locator(".invoice-recipient").textContent()) === "PODJETJE ČŠŽ D.O.O.",
    "second device downloads the code",
  );
  await phone.locator(".invoice-item").first().click();
  await phone.waitForFunction(() => {
    const el = document.querySelector("img.original-image");
    return el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0;
  }, { timeout: 10000 });
  assert(true, "second device shows the downloaded original image");

  await phone.locator("button:has-text('Mark as paid')").click();
  await phone.locator(".paid-badge").waitFor();
  await synced(phone);
  await laptop.reload();
  await laptop.locator(".invoice-item.paid").first().waitFor({ timeout: 10000 });
  assert(true, "paid on the second device shows as paid on the first");

  await laptop.locator(".invoice-item .icon-btn").first().click();
  await laptop.locator(".empty-title:has-text('No codes yet')").waitFor();
  await synced(laptop);
  assert(![...drive.files.values()].some((f) => f.name.startsWith("img-")), "deleting removes the image from Drive");
  await phone.reload();
  await phone.locator(".empty-title:has-text('No codes yet')").waitFor({ timeout: 10000 });
  assert(true, "deleted on the first device disappears on the second");
}

// The Gmail Apps Script drops PDFs into the app folder as inbox-* files.
async function testInbox(browser, url) {
  const drive = fakeDrive();
  const blankPage = await browser.newPage();
  await blankPage.setContent("<p>Splošni pogoji</p>");
  const pdfWithoutCode = await blankPage.pdf();
  await blankPage.close();
  // Email 1: the invoice plus an extra PDF without a code. Email 2: no invoice at all.
  drive.files.set("inbox-1", {
    name: "inbox-msg1-racun.pdf",
    type: "application/pdf",
    body: readFileSync(pdfFixture),
  });
  drive.files.set("inbox-2", { name: "inbox-msg1-pogoji.pdf", type: "application/pdf", body: pdfWithoutCode });
  drive.files.set("inbox-3", { name: "inbox-msg2-cenik.pdf", type: "application/pdf", body: pdfWithoutCode });
  const context = await browser.newContext();
  await context.route("https://accounts.google.com/gsi/client", (route) =>
    route.fulfill({ contentType: "text/javascript", body: FAKE_GIS }));
  await context.route("https://www.googleapis.com/**", drive.handle);
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.syncSteps = [];
    new MutationObserver(() => {
      const text = document.querySelector(".sync-bar span")?.textContent;
      if (text && window.syncSteps.at(-1) !== text) window.syncSteps.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto(url);

  console.log("\nGmail inbox:");
  await page.locator("button:has-text('Sync with Google Drive')").click();
  await page.locator(".sync-bar:has-text('Synced with Google Drive')").waitFor({ timeout: 20000 });
  assert(
    (await page.locator(".invoice-recipient").textContent()) === "PODJETJE ČŠŽ D.O.O.",
    "PDF from the inbox is imported",
  );
  const bannerText = await page.locator(".banner").textContent();
  assert(bannerText?.includes("From Gmail: Added 1"), "banner reports the import");
  const steps = await page.evaluate(() => window.syncSteps);
  assert(
    steps.includes("Importing from Gmail (1 of 3): reading racun.pdf…") &&
      steps.some((step) => step.startsWith("Uploading PODJETJE ČŠŽ D.O.O. to Google Drive")),
    "sync bar shows each import and upload step",
  );
  assert(
    bannerText.includes("cenik.pdf") && !bannerText.includes("pogoji.pdf"),
    "banner names only the email without an invoice, not the extra PDF next to one",
  );
  const names = [...drive.files.values()].map((f) => f.name);
  assert(!names.some((n) => n.startsWith("inbox-")), "inbox files are removed from Drive, failed ones too");
  assert(names.some((n) => n.startsWith("img-")), "imported invoice's image is synced to Drive");
  const index = JSON.parse([...drive.files.values()].find((f) => f.name === "index.json").body.toString());
  assert(index.invoices.length === 1, "imported invoice is in the Drive index");
  await context.close();
}

const { proc, url } = await startPreview();
const browser = await chromium.launch();
let failed = false;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("requestfailed", (r) => errors.push(`request failed: ${r.url()}`));
  page.on("request", (r) => {
    // An http(s) request to a non-localhost host would mean the app is not
    // offline. blob:/data: URLs are in-memory and local by definition.
    const u = new URL(r.url());
    if ((u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "localhost") {
      errors.push(`external request: ${r.url()}`);
    }
  });

  await page.goto(url);
  console.log("Loaded", url);

  // Empty state first.
  assert(await page.locator(".empty-title").isVisible(), "empty state shown initially");

  // Upload the fixture.
  await page.setInputFiles('input[type="file"]', fixture);

  // List item appears with recipient + amount.
  const item = page.locator(".invoice-item").first();
  await item.waitFor({ timeout: 10000 });
  assert(
    (await item.locator(".invoice-recipient").textContent()) === "PODJETJE ČŠŽ D.O.O.",
    "list item shows recipient name (ISO-8859-2 intact)",
  );
  assert(
    (await item.locator(".invoice-amount").textContent())?.includes("14.71"),
    "list item shows amount €14.71",
  );
  assert(
    (await page.locator(".banner-info").textContent())?.includes("Added 1"),
    "banner reports 1 added",
  );

  // Open detail.
  await item.click();
  const qr = page.locator("img.qr-image");
  await qr.waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector("img.qr-image");
    return el instanceof HTMLImageElement && el.src.startsWith("data:image/png") && el.naturalWidth > 0;
  }, { timeout: 10000 });
  assert(true, "EPC QR image rendered");
  assert(
    (await page.locator("img.original-image").getAttribute("src"))?.startsWith("blob:"),
    "original image rendered from stored blob",
  );

  const fieldsText = await page.locator(".fields-card").textContent();
  assert(fieldsText?.includes("SI56 0203 6025 3863 406"), "detail shows recipient IBAN");
  assert(fieldsText?.includes("SI12 1033842574531"), "detail shows reference");

  // Persistence: reload and confirm the item survives (IndexedDB).
  await page.reload();
  await page.locator(".invoice-item").first().waitFor({ timeout: 10000 });
  assert(true, "item persists across reload (IndexedDB)");

  // Dedup: uploading the same code again must not add a second item.
  await page.setInputFiles('input[type="file"]', fixture);
  await page.locator(".banner-info").waitFor({ timeout: 10000 });
  assert(
    (await page.locator(".banner-info").textContent())?.includes("already in your list"),
    "duplicate upload is reported, not added",
  );
  assert((await page.locator(".invoice-item").count()) === 1, "still exactly one item after duplicate");

  // ---- grouping ----
  assert((await page.locator(".group-title").first().textContent()) === "Unpaid", "grouped by payment by default");
  await page.selectOption(".group-by select", "due");
  await page.locator(".invoice-date:text-matches('^(Due |No due date)')").waitFor({ timeout: 5000 });
  assert(true, "grouping by due date shows due dates");
  await page.reload();
  await page.locator(".invoice-item").first().waitFor({ timeout: 10000 });
  assert((await page.locator(".group-by select").inputValue()) === "due", "grouping choice survives reload");
  await page.selectOption(".group-by select", "paid");

  // ---- paid workflow ----
  // Mark paid from the list tick.
  await page.locator(".invoice-item .tick").first().click();
  await page.locator(".invoice-item.paid").first().waitFor({ timeout: 5000 });
  assert(true, "list tick marks the invoice paid");
  assert(
    (await page.locator("button:has-text('Review & pay')").count()) === 0,
    "no unpaid invoices left → Review & pay button hidden",
  );

  // Unmark it and open the pay session.
  await page.locator(".invoice-item .tick").first().click();
  await page.locator(".invoice-item:not(.paid)").first().waitFor({ timeout: 5000 });
  await page.locator("button:has-text('Review & pay')").click();
  await page.locator(".pay-card").first().waitFor({ timeout: 5000 });
  assert((await page.locator(".pay-card").count()) === 1, "pay view lists the one unpaid invoice");
  await page.waitForFunction(() => {
    const el = document.querySelector(".pay-card img.qr-image");
    return el instanceof HTMLImageElement && el.src.startsWith("data:image/png") && el.naturalWidth > 0;
  }, { timeout: 10000 });
  assert(true, "pay card shows the EPC QR");

  // Mark paid from within the pay session → empties out.
  await page.locator(".pay-card-done").first().click();
  await page.locator(".empty-title:has-text('All caught up')").waitFor({ timeout: 5000 });
  assert(true, "paying the last invoice shows the all-caught-up state");

  assert(errors.length === 0, `no external/failed requests (saw: ${errors.join("; ") || "none"})`);

  await testDriveSync(browser, url);
  await testInbox(browser, url);
  console.log("\nE2E PASSED");
} catch (err) {
  failed = true;
  console.error("\nE2E FAILED:", err.message);
} finally {
  await browser.close();
  proc.kill();
}
process.exit(failed ? 1 : 0);
