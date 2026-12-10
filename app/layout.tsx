import type { Metadata, Viewport } from "next";
import "./styles.css";
import "./responsive.css";
export const metadata: Metadata = { title: "NextPay — Sandbox payments", description: "A sandbox-only payment orchestration dashboard." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) { return <html lang="en"><body>{children}</body></html>; }
