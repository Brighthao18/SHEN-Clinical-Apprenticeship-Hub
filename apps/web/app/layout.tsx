import type { Metadata, Viewport } from "next";

import { ServiceWorkerRegistration } from "@/components/service-worker-registration";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "师承临床知识库",
    template: "%s · 师承临床知识库",
  },
  description: "可追溯、可重算的个人中医师承临床知识管理系统",
  applicationName: "师承临床知识库",
  manifest: "/manifest.webmanifest",
};

// Browser chrome colours cannot read CSS variables; these two mirror
// --color-paper in app/globals.css (light and dark).
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f1e9" },
    { media: "(prefers-color-scheme: dark)", color: "#111513" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // data-theme is written by the inline script before hydration.
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {children}
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
