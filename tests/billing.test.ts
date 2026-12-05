import { describe, expect, it } from "vitest";
import {
  calculateCommissionReversalHalala,
  calculateDailyCashCloseoutSummary,
  calculateDoctorCommissionHalala,
  calculateInvoiceTotals,
  evaluatePartialPayment,
  formatSar,
  halalaToSarString,
  sarToHalala,
} from "@/lib/billing/math";
import {
  decodeZatcaPhase1Qr,
  encodeZatcaPhase1Qr,
  isValidSaudiVatNumber,
} from "@/lib/billing/zatca";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import type { EffectiveModuleMap } from "@/types/database";

describe("Saudi ZATCA Phase 1 TLV QR Encoder & Decoder", () => {
  it("encodes Arabic seller names using exact UTF-8 byte lengths (not UTF-16 char length) and decodes cleanly", () => {
    const arabicSeller = "عيادات النخبة لطب الأسنان";
    const utf8ByteLength = Buffer.byteLength(arabicSeller, "utf8");
    expect(utf8ByteLength).toBeGreaterThan(arabicSeller.length); // proves multi-byte Arabic UTF-8

    const base64 = encodeZatcaPhase1Qr({
      sellerName: arabicSeller,
      vatNumber: "300000000000003",
      timestampIso: "2026-12-05T10:30:00Z",
      totalWithVatSar: "575.00",
      vatTotalSar: "75.00",
    });

    // Verify raw TLV header bytes for Tag 1 directly
    const rawBytes = Buffer.from(base64, "base64");
    expect(rawBytes[0]).toBe(1); // Tag 1
    expect(rawBytes[1]).toBe(utf8ByteLength); // Strict UTF-8 byte length

    const decoded = decodeZatcaPhase1Qr(base64);
    expect(decoded).toEqual({
      sellerName: arabicSeller,
      vatNumber: "300000000000003",
      timestampIso: "2026-12-05T10:30:00Z",
      totalWithVatSar: "575.00",
      vatTotalSar: "75.00",
    });
  });

  it("enforces exact 15-digit Saudi VAT number validation", () => {
    expect(isValidSaudiVatNumber("300000000000003")).toBe(true);
    expect(isValidSaudiVatNumber("30000000000000")).toBe(false); // 14 digits
    expect(isValidSaudiVatNumber("30000000000000A")).toBe(false); // non-digit

    expect(() =>
      encodeZatcaPhase1Qr({
        sellerName: "عيادة الرياض",
        vatNumber: "12345",
        timestampIso: "2026-12-05T10:00:00Z",
        totalWithVatSar: "100.00",
        vatTotalSar: "0.00",
      })
    ).toThrow();
  });
});

describe("Exact Halala Financial Arithmetic (Zero Floating-Point Drift)", () => {
  it("avoids IEEE-754 float drift on 19.99 SAR * 3 and computes 0% and 15% VAT accurately", () => {
    const unitHalala = sarToHalala("19.99");
    expect(unitHalala).toBe(1999);

    const zeroVat = calculateInvoiceTotals(
      [{ quantity: 3, unitPriceHalala: unitHalala }],
      0,
      0
    );
    expect(zeroVat).toEqual({
      subtotalHalala: 5997,
      discountHalala: 0,
      taxableHalala: 5997,
      vatHalala: 0,
      totalHalala: 5997,
    });
    expect(halalaToSarString(zeroVat.totalHalala)).toBe("59.97");
    expect(formatSar(zeroVat.totalHalala)).toBe("59.97 ر.س");

    // Multi-item with discount + 15% VAT: (2*250.00 + 1*100.00) = 600.00 - 100.00 = 500.00 + 15% (75.00) = 575.00
    const standardVat = calculateInvoiceTotals(
      [
        { quantity: 2, unitPriceHalala: sarToHalala(250) },
        { quantity: 1, unitPriceHalala: sarToHalala(100) },
      ],
      sarToHalala(100),
      15
    );
    expect(standardVat).toEqual({
      subtotalHalala: 60000,
      discountHalala: 10000,
      taxableHalala: 50000,
      vatHalala: 7500,
      totalHalala: 57500,
    });
  });

  it("rejects discount exceeding invoice subtotal", () => {
    expect(() =>
      calculateInvoiceTotals(
        [{ quantity: 1, unitPriceHalala: 10000 }],
        15000,
        15
      )
    ).toThrow(RangeError);
  });
});

describe("Partial Payment Boundary Validation", () => {
  it("transitions issued -> partially_paid -> paid and rejects overpayment or refunded invoices", () => {
    const firstPay = evaluatePartialPayment({
      totalHalala: 57500,
      paidHalala: 0,
      paymentAmountHalala: 20000,
      currentStatus: "issued",
    });
    expect(firstPay).toEqual({
      ok: true,
      nextPaidHalala: 20000,
      remainingHalala: 37500,
      nextStatus: "partially_paid",
    });

    const overPay = evaluatePartialPayment({
      totalHalala: 57500,
      paidHalala: 20000,
      paymentAmountHalala: 40000,
      currentStatus: "partially_paid",
    });
    expect(overPay.ok).toBe(false);
    if (!overPay.ok) {
      expect(overPay.code).toBe("OVERPAYMENT");
    }

    const finalPay = evaluatePartialPayment({
      totalHalala: 57500,
      paidHalala: 20000,
      paymentAmountHalala: 37500,
      currentStatus: "partially_paid",
    });
    expect(finalPay).toEqual({
      ok: true,
      nextPaidHalala: 57500,
      remainingHalala: 0,
      nextStatus: "paid",
    });

    const refundedPay = evaluatePartialPayment({
      totalHalala: 57500,
      paidHalala: 0,
      paymentAmountHalala: 10000,
      currentStatus: "refunded",
    });
    expect(refundedPay.ok).toBe(false);
  });
});

describe("Doctor Commission Ledger & Credit-Note Reversal", () => {
  it("computes exact pre-VAT commission and exact negative reversal on credit-note refund", () => {
    const netPreVatHalala = 50000; // 500.00 SAR
    const earning = calculateDoctorCommissionHalala(netPreVatHalala, 25);
    expect(earning).toBe(12500); // 125.00 SAR

    const reversal = calculateCommissionReversalHalala(earning);
    expect(reversal).toBe(-12500);
    expect(earning + reversal).toBe(0);
    expect(halalaToSarString(reversal)).toBe("-125.00");
  });
});

describe("Daily Cash Register Closeout Variance & Billing RBAC", () => {
  it("groups payment methods including BNPL (Tabby + Tamara) and detects match, shortage, and overage", () => {
    const payments = [
      { amount_halala: 30000, payment_method: "cash" as const },
      { amount_halala: 50000, payment_method: "mada" as const },
      { amount_halala: 20000, payment_method: "card" as const },
      { amount_halala: 40000, payment_method: "tabby" as const },
      { amount_halala: 35000, payment_method: "tamara" as const },
      { amount_halala: 15000, payment_method: "bank_transfer" as const },
    ];

    const exact = calculateDailyCashCloseoutSummary({
      payments,
      countedCashHalala: 30000,
      countedMadaHalala: 50000,
    });
    expect(exact.expectedBnplHalala).toBe(75000);
    expect(exact.varianceCashHalala).toBe(0);
    expect(exact.cashVarianceState).toBe("match");
    expect(exact.madaVarianceState).toBe("match");

    const mismatch = calculateDailyCashCloseoutSummary({
      payments,
      countedCashHalala: 28000, // 20 SAR shortage
      countedMadaHalala: 51000, // 10 SAR overage
    });
    expect(mismatch.varianceCashHalala).toBe(-2000);
    expect(mismatch.cashVarianceState).toBe("shortage");
    expect(mismatch.varianceMadaHalala).toBe(1000);
    expect(mismatch.madaVarianceState).toBe("overage");
  });

  it("denies doctor (403) on billing_packages while allowing clinic_owner and receptionist", () => {
    const billingEnabled: EffectiveModuleMap = {
      appointments_whatsapp: true,
      live_queue: true,
      smart_emr: true,
      billing_packages: true,
      auto_recall: false,
      smart_reviews: false,
    };

    const doctorCheck = evaluateModuleAccess({
      moduleKey: "billing_packages",
      effectiveModules: billingEnabled,
      role: "doctor",
    });
    expect(doctorCheck.allowed).toBe(false);
    if (!doctorCheck.allowed) {
      expect(doctorCheck.status).toBe(403);
      expect(doctorCheck.reason).toBe("role_forbidden");
    }

    expect(
      evaluateModuleAccess({
        moduleKey: "billing_packages",
        effectiveModules: billingEnabled,
        role: "receptionist",
      }).allowed
    ).toBe(true);

    expect(
      evaluateModuleAccess({
        moduleKey: "billing_packages",
        effectiveModules: billingEnabled,
        role: "clinic_owner",
      }).allowed
    ).toBe(true);
  });
});
