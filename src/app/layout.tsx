import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "医研手记 · 临床肿瘤学复试备考",
    template: "%s · 医研手记",
  },
  description: "围绕《临床肿瘤学》的复试备考系统：教材精读、文献打卡、英语口语与模拟面试，把每天的复习收进一个入口。",
  applicationName: "医研手记",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#143f36",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
