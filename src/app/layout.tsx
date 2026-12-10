import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PlaySwarm — 50-Bot Level Linter",
  description: "Build a platformer level, run 50 bots, and verify geometry fixes.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
