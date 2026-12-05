import QRCode from "qrcode";
import { resolveAppBaseUrl } from "@/lib/whatsapp/provider";

export function buildQueueTrackingUrl(
  trackingToken: string,
  baseUrl?: string
): string {
  return `${resolveAppBaseUrl(baseUrl)}/queue/track/${encodeURIComponent(trackingToken)}`;
}

export function buildQueueTvUrl(boardToken: string, baseUrl?: string): string {
  return `${resolveAppBaseUrl(baseUrl)}/queue/tv/${encodeURIComponent(boardToken)}`;
}

/**
 * Generates a crisp local QR code SVG string using the `qrcode` npm package.
 * Never sends tracking URLs to any external third-party QR image service.
 */
export async function generateLocalQrSvg(targetUrl: string): Promise<string> {
  return QRCode.toString(targetUrl, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 240,
    color: {
      dark: "#0f172a",
      light: "#ffffff",
    },
  });
}

/**
 * Generates a local PNG data URL for printing/rendering QR slips cleanly in client modals.
 */
export async function generateLocalQrDataUrl(
  targetUrl: string
): Promise<string> {
  return QRCode.toDataURL(targetUrl, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 260,
    color: {
      dark: "#0f172a",
      light: "#ffffff",
    },
  });
}
