import type { Metadata } from "next";
import { Inter } from "next/font/google";

import { getProvider } from "@/generation/provider";
import { OpenHiggsfieldApp } from "@/openhiggsfield/openhiggsfield-app";

import { loadCatalog } from "@/server/catalog";

import "@/openhiggsfield/openhiggsfield.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-ohf-inter",
  display: "swap",
});

/* Title, description and the Open Graph block all come from the root, which
   already describes this surface. Only the canonical link is route-specific. */
export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

/* The provider is a runtime setting, and OpenRouter's list is read live. */
export const dynamic = "force-dynamic";

export default async function OpenHiggsfieldPage() {
  const provider = getProvider();
  const models = provider === "openrouter" ? await loadCatalog() : undefined;
  return (
    <OpenHiggsfieldApp fontClassName={inter.variable} provider={provider} models={models} />
  );
}
