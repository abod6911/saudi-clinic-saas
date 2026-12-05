import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const ibmPlexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-arabic",
  display: "swap",
});

export const metadata: Metadata = {
  title: "عيادتي السحابية | نظام إدارة العيادات الطبية",
  description:
    "منصة متكاملة لإدارة العيادات والمجمعات الطبية في المملكة العربية السعودية: المواعيد، الطابور الذكي، الملف الطبي، الفوترة الضريبية، واستدعاء المرضى.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f766e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" className={ibmPlexSansArabic.variable}>
      <body className="min-h-screen bg-[#F8FAFC] font-[family-name:var(--font-arabic)] text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
