import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "CodeCompass",
  description: "Discover open-source repositories, explore their code, and find places to contribute.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <header className="border-b bg-background">
          <nav aria-label="Main" className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
            <Link href="/discover" className="font-semibold tracking-tight">CodeCompass</Link>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground sm:gap-x-6">
              <Link href="/contributions" prefetch={false} className="hover:text-foreground">Progress</Link>
              <Link href="/profile" prefetch={false} className="hover:text-foreground">Profile</Link>
              <Link href="/account" prefetch={false} className="hover:text-foreground">Account</Link>
            </div>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
