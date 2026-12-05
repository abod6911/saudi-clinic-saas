export interface ZatcaPhase1QrInput {
  readonly sellerName: string;
  readonly vatNumber: string;
  readonly timestampIso: string;
  readonly totalWithVatSar: string;
  readonly vatTotalSar: string;
}

export interface ZatcaPhase1QrDecoded {
  readonly sellerName: string;
  readonly vatNumber: string;
  readonly timestampIso: string;
  readonly totalWithVatSar: string;
  readonly vatTotalSar: string;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function encodeTlvField(tag: number, value: string): Uint8Array {
  const valueBytes = utf8Encoder.encode(value);
  if (valueBytes.length > 255) {
    throw new RangeError(
      `ZATCA TLV Tag ${tag} UTF-8 byte length (${valueBytes.length}) exceeds 255 bytes.`
    );
  }
  const out = new Uint8Array(2 + valueBytes.length);
  out[0] = tag;
  out[1] = valueBytes.length;
  out.set(valueBytes, 2);
  return out;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isValidSaudiVatNumber(vatNumber: string): boolean {
  return /^[0-9]{15}$/.test(vatNumber.trim());
}

/**
 * Saudi ZATCA Phase 1 TLV QR Encoder (Tags 1–5):
 *   Tag 1: Seller Name (UTF-8)
 *   Tag 2: Seller 15-digit VAT Registration Number
 *   Tag 3: Invoice Timestamp (ISO 8601)
 *   Tag 4: Invoice Total (with VAT, 2 decimals)
 *   Tag 5: VAT Total (2 decimals)
 *
 * Uses strict UTF-8 byte lengths (Uint8Array) so Arabic clinic names encode
 * accurately per ZATCA e-invoicing specification.
 */
export function encodeZatcaPhase1Qr(input: ZatcaPhase1QrInput): string {
  const sellerName = input.sellerName.trim();
  const vatNumber = input.vatNumber.trim();
  const timestampIso = input.timestampIso.trim();
  const totalWithVatSar = input.totalWithVatSar.trim();
  const vatTotalSar = input.vatTotalSar.trim();

  if (sellerName.length === 0) {
    throw new Error("ZATCA Tag 1 (sellerName) is required.");
  }
  if (!isValidSaudiVatNumber(vatNumber)) {
    throw new Error(
      "ZATCA Tag 2 (vatNumber) must be an exact 15-digit numeric VAT number."
    );
  }
  if (!timestampIso) {
    throw new Error("ZATCA Tag 3 (timestampIso) is required.");
  }
  if (!/^\d+\.\d{2}$/.test(totalWithVatSar)) {
    throw new Error("ZATCA Tag 4 (totalWithVatSar) must be formatted as 0.00.");
  }
  if (!/^\d+\.\d{2}$/.test(vatTotalSar)) {
    throw new Error("ZATCA Tag 5 (vatTotalSar) must be formatted as 0.00.");
  }

  const segments = [
    encodeTlvField(1, sellerName),
    encodeTlvField(2, vatNumber),
    encodeTlvField(3, timestampIso),
    encodeTlvField(4, totalWithVatSar),
    encodeTlvField(5, vatTotalSar),
  ];

  const totalLength = segments.reduce((sum, seg) => sum + seg.length, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const seg of segments) {
    combined.set(seg, offset);
    offset += seg.length;
  }

  return uint8ArrayToBase64(combined);
}

/**
 * Decodes and validates a Base64 ZATCA Phase 1 TLV payload back into Tags 1–5.
 */
export function decodeZatcaPhase1Qr(base64: string): ZatcaPhase1QrDecoded {
  const bytes = base64ToUint8Array(base64.trim());
  const tags = new Map<number, string>();

  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 2 > bytes.length) {
      throw new Error("Malformed ZATCA TLV buffer: truncated header.");
    }
    const tag = bytes[offset]!;
    const length = bytes[offset + 1]!;
    offset += 2;

    if (offset + length > bytes.length) {
      throw new Error(
        `Malformed ZATCA TLV buffer: Tag ${tag} length ${length} exceeds bounds.`
      );
    }

    const slice = bytes.subarray(offset, offset + length);
    tags.set(tag, utf8Decoder.decode(slice));
    offset += length;
  }

  const sellerName = tags.get(1);
  const vatNumber = tags.get(2);
  const timestampIso = tags.get(3);
  const totalWithVatSar = tags.get(4);
  const vatTotalSar = tags.get(5);

  if (
    sellerName === undefined ||
    vatNumber === undefined ||
    timestampIso === undefined ||
    totalWithVatSar === undefined ||
    vatTotalSar === undefined
  ) {
    throw new Error("Incomplete ZATCA Phase 1 TLV payload: missing required tag (1-5).");
  }

  return {
    sellerName,
    vatNumber,
    timestampIso,
    totalWithVatSar,
    vatTotalSar,
  };
}
