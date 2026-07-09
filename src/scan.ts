import { readBarcodesFromImageFile, setZXingModuleOverrides } from "zxing-wasm/reader";
// Bundle the WASM with the app (Vite copies it into dist/) instead of using
// zxing-wasm's default, which fetches it from the jsDelivr CDN. This keeps the
// app fully offline.
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

setZXingModuleOverrides({
  locateFile: (path, prefix) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
});

/** Thrown when an image cannot be read or contains no QR code. */
export class ScanError extends Error {}

/**
 * Decode a QR code from an image file and return its text.
 *
 * Uses the zxing-cpp WASM decoder, which is far more tolerant of dense codes,
 * low resolution, and missing quiet zones than a pure-JS decoder — real UPN
 * codes are often all three.
 *
 * UPN codes are encoded in ISO-8859-2 (Latin-2), so we decode the raw bytes
 * ourselves; otherwise Slovenian characters (č, š, ž) come out garbled.
 */
export async function scanQrFromFile(file: File): Promise<string> {
  let results;
  try {
    results = await readBarcodesFromImageFile(file, {
      formats: ["QRCode"],
      tryHarder: true,
    });
  } catch {
    throw new ScanError("This file could not be read as an image.");
  }
  if (results.length === 0) {
    throw new ScanError("No QR code was found in this image.");
  }
  return new TextDecoder("iso-8859-2").decode(results[0].bytes);
}
