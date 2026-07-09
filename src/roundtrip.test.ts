import { describe, it, expect } from "vitest";
import { readBarcodes } from "zxing-wasm/reader";
import QRCode from "qrcode";
import { parseUpn } from "./upn";
import { buildEpcPayload } from "./epc";

// In Node, zxing-wasm loads the WASM co-located with its package (no network).

// ISO-8859-2 byte values for the Slovenian characters used below.
const LATIN2: Record<string, number> = {
  Č: 0xc8,
  Š: 0xa9,
  Ž: 0xae,
  č: 0xe8,
  š: 0xb9,
  ž: 0xbe,
};

// Encode a string to ISO-8859-2 bytes — this is how a real UPN generator emits
// the QR payload (Node's TextEncoder only does UTF-8, so we map by hand).
function toLatin2(s: string): Uint8Array {
  return Uint8Array.from(
    [...s].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : (LATIN2[c] ?? 0x3f))),
  );
}

// Render a qrcode matrix to an RGBA buffer, with a quiet zone.
function toImageData(bytes: Uint8Array): ImageData {
  const qr = QRCode.create([{ data: Buffer.from(bytes), mode: "byte" }], {
    errorCorrectionLevel: "M",
  });
  const size = qr.modules.size;
  const quiet = 4;
  const scale = 4;
  const dim = (size + quiet * 2) * scale;
  const data = new Uint8ClampedArray(dim * dim * 4).fill(255); // white, opaque

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (qr.modules.data[row * size + col] !== 1) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = ((row + quiet) * scale + dy) * dim + ((col + quiet) * scale + dx);
          data[px * 4] = 0;
          data[px * 4 + 1] = 0;
          data[px * 4 + 2] = 0;
        }
      }
    }
  }
  return { data, width: dim, height: dim } as ImageData;
}

describe("scan → parse → EPC round trip", () => {
  it("recovers ISO-8859-2 Slovenian text through the zxing decode path", async () => {
    const raw = [
      "UPNQR", "", "", "", "",
      "JANEZ NOVAK", "DUNAJSKA CESTA 1", "1000 LJUBLJANA",
      "00000001471", "", "", "OTHR", "Plačilo računa", "17.04.2026",
      "SI56020360253863406", "SI121033842574531",
      "PODJETJE ČŠŽ D.O.O.", "POVŠETOVA ULICA 6", "1000 LJUBLJANA", "201",
    ].join("\n");

    const results = await readBarcodes(toImageData(toLatin2(raw)), {
      formats: ["QRCode"],
      tryHarder: true,
    });
    expect(results.length).toBeGreaterThan(0);

    // Decoding the raw bytes as ISO-8859-2 restores the original text.
    const decoded = new TextDecoder("iso-8859-2").decode(results[0].bytes);
    expect(decoded).toBe(raw);

    const fields = parseUpn(decoded);
    expect(fields.recipientName).toBe("PODJETJE ČŠŽ D.O.O.");
    expect(fields.amount).toBeCloseTo(14.71);

    const payload = buildEpcPayload(fields);
    expect(payload).toContain("PODJETJE ČŠŽ D.O.O.");
    expect(payload).toContain("EUR14.71");
  });
});
