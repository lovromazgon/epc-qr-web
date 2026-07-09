// End-to-end smoke test: builds are served by `vite preview`, then a headless
// Chromium uploads a fixture UPN QR and checks the full flow — list item,
// detail view, EPC QR image, and parsed fields. Run with `npm run test:e2e`.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "upn-sample.png");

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
  console.log("\nE2E PASSED");
} catch (err) {
  failed = true;
  console.error("\nE2E FAILED:", err.message);
} finally {
  await browser.close();
  proc.kill();
}
process.exit(failed ? 1 : 0);
