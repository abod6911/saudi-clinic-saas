import type {
  InvoiceStatus,
  PaymentMethod,
  ServiceCategory,
} from "@/types/database";

export interface InvoiceLineCalcInput {
  readonly quantity: number;
  readonly unitPriceHalala: number;
}

export interface InvoiceTotalsResult {
  readonly subtotalHalala: number;
  readonly discountHalala: number;
  readonly taxableHalala: number;
  readonly vatHalala: number;
  readonly totalHalala: number;
}

export interface PaymentRecordForCloseout {
  readonly amount_halala: number;
  readonly payment_method: PaymentMethod;
}

export interface DailyCloseoutComputation {
  readonly expectedCashHalala: number;
  readonly expectedMadaHalala: number;
  readonly expectedCardHalala: number;
  readonly expectedBnplHalala: number;
  readonly expectedTransferHalala: number;
  readonly totalExpectedHalala: number;
  readonly countedCashHalala: number;
  readonly countedMadaHalala: number;
  readonly varianceCashHalala: number;
  readonly varianceMadaHalala: number;
  readonly cashVarianceState: "match" | "shortage" | "overage";
  readonly madaVarianceState: "match" | "shortage" | "overage";
}

export const PAYMENT_METHOD_LABELS_AR: Readonly<Record<PaymentMethod, string>> =
  {
    cash: "نقداً (كاش)",
    mada: "مدى (Mada)",
    card: "بطاقة ائتمانية",
    tabby: "تابي (Tabby)",
    tamara: "تمارا (Tamara)",
    bank_transfer: "تحويل بنكي",
  };

export const PAYMENT_METHODS_LIST: readonly PaymentMethod[] = [
  "cash",
  "mada",
  "card",
  "tabby",
  "tamara",
  "bank_transfer",
];

export const SERVICE_CATEGORY_LABELS_AR: Readonly<
  Record<ServiceCategory, string>
> = {
  consultation: "كشف / استشارة",
  procedure: "إجراء طبي",
  package: "باقة جلسات",
  lab: "تحليل / أشعة",
};

export const INVOICE_STATUS_META: Readonly<
  Record<InvoiceStatus, { labelAr: string; badgeClass: string }>
> = {
  issued: {
    labelAr: "صادرة (غير مدفوعة)",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-300",
  },
  partially_paid: {
    labelAr: "مدفوعة جزئياً",
    badgeClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-300",
  },
  paid: {
    labelAr: "مدفوعة بالكامل",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300",
  },
  refunded: {
    labelAr: "مرتجعة (إشعار دائن)",
    badgeClass: "bg-rose-50 text-rose-800 ring-1 ring-rose-300",
  },
};

/**
 * Converts a SAR decimal amount (string or number) into exact integer halalas
 * with zero floating-point drift (e.g., 19.99 -> 1999).
 */
export function sarToHalala(sar: number | string): number {
  const str = typeof sar === "number" ? sar.toFixed(2) : sar.trim();
  if (!/^-?\d+(?:\.\d{1,4})?$/.test(str)) {
    throw new RangeError(`Invalid SAR amount: ${String(sar)}`);
  }
  const negative = str.startsWith("-");
  const unsigned = negative ? str.slice(1) : str;
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  const paddedFrac = (fracPart + "00").slice(0, 2);
  const thirdDigit = Number(fracPart[2] ?? "0");
  let halala = Number(wholePart) * 100 + Number(paddedFrac);
  if (thirdDigit >= 5) {
    halala += 1;
  }
  return negative ? -halala : halala;
}

/**
 * Formats exact integer halalas into a 2-decimal SAR string (e.g., 5997 -> "59.97").
 */
export function halalaToSarString(halala: number): string {
  if (!Number.isInteger(halala)) {
    throw new RangeError("Halala amount must be an integer");
  }
  const sign = halala < 0 ? "-" : "";
  const abs = Math.abs(halala);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

export function formatSar(halala: number): string {
  return `${halalaToSarString(halala)} ر.س`;
}

/**
 * Exact integer halala invoice calculator supporting 0% (Saudi citizen exemption)
 * and 15% VAT with zero floating-point drift.
 */
export function calculateInvoiceTotals(
  items: readonly InvoiceLineCalcInput[],
  discountHalala: number,
  vatRate: 0 | 15
): InvoiceTotalsResult {
  if (items.length === 0) {
    throw new RangeError("Invoice must contain at least one item");
  }
  if (!Number.isInteger(discountHalala) || discountHalala < 0) {
    throw new RangeError("discountHalala must be a non-negative integer");
  }
  if (vatRate !== 0 && vatRate !== 15) {
    throw new RangeError("Saudi VAT rate must be 0 or 15");
  }

  let subtotalHalala = 0;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new RangeError("Item quantity must be a positive integer");
    }
    if (!Number.isInteger(item.unitPriceHalala) || item.unitPriceHalala < 0) {
      throw new RangeError("Item unitPriceHalala must be a non-negative integer");
    }
    subtotalHalala += item.quantity * item.unitPriceHalala;
  }

  if (discountHalala > subtotalHalala) {
    throw new RangeError("Discount cannot exceed invoice subtotal");
  }

  const taxableHalala = subtotalHalala - discountHalala;
  const vatHalala = Math.round((taxableHalala * vatRate) / 100);
  const totalHalala = taxableHalala + vatHalala;

  return {
    subtotalHalala,
    discountHalala,
    taxableHalala,
    vatHalala,
    totalHalala,
  };
}

/**
 * Validates and computes next payment state for partial or full invoice settlement.
 */
export function evaluatePartialPayment(params: {
  totalHalala: number;
  paidHalala: number;
  paymentAmountHalala: number;
  currentStatus: InvoiceStatus;
}):
  | {
      ok: true;
      nextPaidHalala: number;
      remainingHalala: number;
      nextStatus: "partially_paid" | "paid";
    }
  | { ok: false; code: string; messageAr: string } {
  const { totalHalala, paidHalala, paymentAmountHalala, currentStatus } =
    params;

  if (currentStatus === "paid" || currentStatus === "refunded") {
    return {
      ok: false,
      code: "INVALID_INVOICE_STATUS",
      messageAr: "لا يمكن تسجيل دفعة على فاتورة مسددة أو مرتجعة.",
    };
  }

  if (!Number.isInteger(paymentAmountHalala) || paymentAmountHalala <= 0) {
    return {
      ok: false,
      code: "INVALID_AMOUNT",
      messageAr: "مبلغ الدفعة يجب أن يكون أكبر من صفر.",
    };
  }

  const nextPaidHalala = paidHalala + paymentAmountHalala;
  if (nextPaidHalala > totalHalala) {
    return {
      ok: false,
      code: "OVERPAYMENT",
      messageAr: "مبلغ الدفعة يتجاوز الرصيد المتبقي على الفاتورة.",
    };
  }

  const remainingHalala = totalHalala - nextPaidHalala;
  const nextStatus = remainingHalala === 0 ? "paid" : "partially_paid";

  return {
    ok: true,
    nextPaidHalala,
    remainingHalala,
    nextStatus,
  };
}

/**
 * Calculates doctor commission in exact halalas based on net pre-VAT revenue.
 */
export function calculateDoctorCommissionHalala(
  netPreVatHalala: number,
  commissionRatePercent: number
): number {
  if (!Number.isInteger(netPreVatHalala) || netPreVatHalala < 0) {
    throw new RangeError("netPreVatHalala must be a non-negative integer");
  }
  if (
    !Number.isFinite(commissionRatePercent) ||
    commissionRatePercent < 0 ||
    commissionRatePercent > 100
  ) {
    throw new RangeError("commissionRatePercent must be between 0 and 100");
  }
  return Math.round((netPreVatHalala * commissionRatePercent) / 100);
}

/**
 * Produces exact signed negative reversal for credit-note refunds.
 */
export function calculateCommissionReversalHalala(
  earningHalala: number
): number {
  if (!Number.isInteger(earningHalala) || earningHalala < 0) {
    throw new RangeError("earningHalala must be a non-negative integer");
  }
  return earningHalala === 0 ? 0 : -earningHalala;
}

function classifyVariance(variance: number): "match" | "shortage" | "overage" {
  if (variance === 0) return "match";
  return variance < 0 ? "shortage" : "overage";
}

export function calculateDailyCashCloseoutSummary(params: {
  payments: readonly PaymentRecordForCloseout[];
  countedCashHalala: number;
  countedMadaHalala: number;
}): DailyCloseoutComputation {
  let expectedCashHalala = 0;
  let expectedMadaHalala = 0;
  let expectedCardHalala = 0;
  let expectedBnplHalala = 0;
  let expectedTransferHalala = 0;

  for (const payment of params.payments) {
    switch (payment.payment_method) {
      case "cash":
        expectedCashHalala += payment.amount_halala;
        break;
      case "mada":
        expectedMadaHalala += payment.amount_halala;
        break;
      case "card":
        expectedCardHalala += payment.amount_halala;
        break;
      case "tabby":
      case "tamara":
        expectedBnplHalala += payment.amount_halala;
        break;
      case "bank_transfer":
        expectedTransferHalala += payment.amount_halala;
        break;
    }
  }

  const varianceCashHalala = params.countedCashHalala - expectedCashHalala;
  const varianceMadaHalala = params.countedMadaHalala - expectedMadaHalala;

  return {
    expectedCashHalala,
    expectedMadaHalala,
    expectedCardHalala,
    expectedBnplHalala,
    expectedTransferHalala,
    totalExpectedHalala:
      expectedCashHalala +
      expectedMadaHalala +
      expectedCardHalala +
      expectedBnplHalala +
      expectedTransferHalala,
    countedCashHalala: params.countedCashHalala,
    countedMadaHalala: params.countedMadaHalala,
    varianceCashHalala,
    varianceMadaHalala,
    cashVarianceState: classifyVariance(varianceCashHalala),
    madaVarianceState: classifyVariance(varianceMadaHalala),
  };
}
