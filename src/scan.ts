import { readBarcodesFromImageData, readBarcodesFromImageFile, setZXingModuleOverrides } from "zxing-wasm/reader";
import type { ReadResult } from "zxing-wasm/reader";
// Bundle the WASM with the app (Vite copies it into dist/) instead of using
// zxing-wasm's default, which fetches it from the jsDelivr CDN. This keeps the
// app fully offline.
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

setZXingModuleOverrides({
  locateFile: (path, prefix) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
});

/** Thrown when an image cannot be read or contains no QR code. */
export class ScanError extends Error {}

export interface ScanResult {
  text: string;
  /** Image to keep as the invoice's original: the upload itself, or the rendered PDF page. */
  image: Blob;
}

const READER_OPTIONS = { formats: ["QRCode" as const], tryHarder: true };

/**
 * Decode a QR code from an image or PDF file and return its text.
 *
 * Uses the zxing-cpp WASM decoder, which is far more tolerant of dense codes,
 * low resolution, and missing quiet zones than a pure-JS decoder — real UPN
 * codes are often all three.
 *
 * UPN codes are encoded in ISO-8859-2 (Latin-2), so we decode the raw bytes
 * ourselves; otherwise Slovenian characters (č, š, ž) come out garbled.
 */
export async function scanQrFromFile(file: File): Promise<ScanResult> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    return scanPdf(file);
  }
  let results;
  try {
    results = await readBarcodesFromImageFile(file, READER_OPTIONS);
  } catch {
    throw new ScanError("This file could not be read as an image.");
  }
  if (results.length === 0) {
    throw new ScanError("No QR code was found in this image.");
  }
  return { text: decode(results[0]), image: file };
}

function decode(result: ReadResult): string {
  return new TextDecoder("iso-8859-2").decode(result.bytes);
}

// Render scale (1 = 72 dpi). 3 keeps small printed QR codes decodable.
const PDF_SCALE = 3;

async function scanPdf(file: File): Promise<ScanResult> {
  // Loaded on demand so image-only users don't download pdf.js.
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    throw new ScanError("This file could not be read as a PDF.");
  }
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: PDF_SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d")!;
      // White background: PDF pages are transparent, which zxing reads as black.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas: null, canvasContext: ctx, viewport }).promise;

      const results = await readBarcodesFromImageData(
        ctx.getImageData(0, 0, canvas.width, canvas.height),
        READER_OPTIONS,
      );
      if (results.length > 0) {
        const image = await pageImage(canvas);
        if (!image) throw new ScanError("The PDF page could not be converted to an image.");
        return { text: decode(results[0]), image };
      }
    }
  } finally {
    void task.destroy();
  }
  throw new ScanError("No QR code was found in this PDF.");
}

// Stored page image scale, relative to the scan render. The image is only for
// reading the invoice, and it is synced to Drive, so it is kept small.
const STORED_IMAGE_RATIO = 0.5;

function pageImage(scan: HTMLCanvasElement): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(scan.width * STORED_IMAGE_RATIO);
  canvas.height = Math.round(scan.height * STORED_IMAGE_RATIO);
  canvas.getContext("2d")!.drawImage(scan, 0, 0, canvas.width, canvas.height);
  return new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
}
