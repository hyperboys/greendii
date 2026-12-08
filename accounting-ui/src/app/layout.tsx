import type { Metadata } from "next";
import { Noto_Sans_Thai, Public_Sans } from "next/font/google";
import "./globals.css";
import { AccountingAccessProvider } from "@/components/accounting-access-provider";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { UnitOptions } from "@/components/unit-options";
import { BusyOverlay } from "@/components/busy-overlay";

const publicSans = Public_Sans({
  variable: "--font-public-sans",
  subsets: ["latin"],
});

const notoSansThai = Noto_Sans_Thai({
  variable: "--font-noto-thai",
  subsets: ["thai"],
});

export const metadata: Metadata = {
  title: "GreenDii Accounting",
  description: "ระบบบัญชีและการเงิน GreenDii",
  icons: { icon: "/logo.ico" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th" className={`${publicSans.variable} ${notoSansThai.variable}`}>
      <head>
        <link rel="preload" href="/fonts/CordiaNew.ttf" as="font" type="font/ttf" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/CordiaNew-Bold.ttf" as="font" type="font/ttf" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/BRUSHSCI.TTF" as="font" type="font/ttf" crossOrigin="anonymous" />
      </head>
      <body>
        <Suspense fallback={<div className="grid min-h-screen place-items-center text-sm text-[#657069]">กำลังโหลด...</div>}>
          <AccountingAccessProvider><AppShell><UnitOptions />{children}</AppShell></AccountingAccessProvider>
          <BusyOverlay />
        </Suspense>
      </body>
    </html>
  );
}
