import type { Metadata } from "next";
import "./styles.css";
export const metadata: Metadata = { title: "NextPay — Sandbox payments", description: "A sandbox-only payment orchestration dashboard." };
export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) { return <html lang="en"><body>{children}</body></html>; }
