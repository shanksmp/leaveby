import type { Metadata, Viewport } from "next";
import { Big_Shoulders, Instrument_Sans } from "next/font/google";
import { preconnect, preload } from "react-dom";
import { Visits } from "@/components/Visits";
import "./globals.css";

const display = Big_Shoulders({ subsets: ["latin"], weight: ["700", "800"], variable: "--display" });
const text = Instrument_Sans({ subsets: ["latin"], variable: "--text" });

const title = "Leaveby: when to leave for the 'L'", description = "A live 3D map of Chicago's 'L' that tells you when to leave for your train. Independent, not affiliated with CTA.";
export const metadata: Metadata = {
  metadataBase: new URL("https://leaveby-lac.vercel.app"), // link previews need full addresses: change this if the site moves
  title, description,
  // What chat apps show for a shared link. The picture is opengraph-image.jpg in this folder.
  openGraph: { title, description, url: "/", siteName: "Leaveby", type: "website" },
  twitter: { card: "summary_large_image" },
  robots: { index: false, follow: false }, // a test version for invited people: remove this line to be found in search
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#e6eaea" };

export default function Layout({ children }: { children: React.ReactNode }) {
  preload("/network.json?v=2", { as: "fetch", crossOrigin: "anonymous" });
  preconnect("https://tiles.openfreemap.org", { crossOrigin: "anonymous" });
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body>{children}{process.env.VERCEL_ENV === "production" && <Visits />}</body>
    </html>
  );
}
