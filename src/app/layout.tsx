import type { Metadata, Viewport } from "next";
import { Noto_Sans, Noto_Sans_Tamil } from "next/font/google";
import "./globals.css";
import AppShell from "@/components/layout/AppShell";
import { AuthProvider } from "@/lib/auth/AuthContext";
import { CompanyProvider } from "@/components/company/CompanyContext";

// Apple devices use their own system font; Windows and Android use Noto Sans, and Noto Sans Tamil for Tamil names
const notoSans = Noto_Sans({ subsets: ["latin"], variable: "--font-noto-sans", display: "swap" });
const notoTamil = Noto_Sans_Tamil({ subsets: ["tamil"], variable: "--font-noto-tamil", display: "swap", preload: false });

export const metadata: Metadata = {
  title: "Tamilnadu Suppliers - Rental Inventory, Quotations & Billing System",
  description: "Enterprise Rental Inventory Management and Billing System for Tamilnadu Suppliers, Vellore, Tamil Nadu.",
};

// viewport-fit: the bars at the top and bottom reach the edges of an iPhone; zooming with two fingers stays allowed
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#f7f7f9" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${notoSans.variable} ${notoTamil.variable}`} suppressHydrationWarning>
      <body className="antialiased text-slate-900">
        <AuthProvider>
          <CompanyProvider>
            <AppShell>{children}</AppShell>
          </CompanyProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
