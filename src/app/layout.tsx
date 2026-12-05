import type { Metadata } from "next";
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
  title: "منصة عيادتي السحابية | إدارة العيادات الطبية السعودية",
  description:
    "منصة SaaS متعددة المستأجرين ومعيارية لإدارة العيادات الطبية في المملكة العربية السعودية بأعلى معايير الأمان وعزل البيانات.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" className={ibmPlexSansArabic.variable}>
      <body className="min-h-screen bg-slate-50 font-[family-name:var(--font-arabic)] text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
