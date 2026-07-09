import QRCode from "qrcode";

/**
 * Render an EPC payload to a PNG data URL. Error-correction level M is the EPC
 * recommendation.
 */
export function renderEpcQr(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: "M",
    margin: 2,
    scale: 8,
    color: { dark: "#0f172a", light: "#ffffff" },
  });
}
