"use client";

import { useEffect, useRef } from "react";
import QRCode from "qrcode";

interface LocalQrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

/**
 * Renders a QR code 100% locally onto an HTML canvas using the `qrcode` package.
 * Never makes any external network request or leaks tokens to third-party QR services.
 */
export function LocalQrCanvas({
  value,
  size = 200,
  className = "",
}: LocalQrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;

    void QRCode.toCanvas(canvas, value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    });
  }, [value, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-label="رمز الاستجابة السريعة لتتبع الدور"
      className={className}
    />
  );
}
