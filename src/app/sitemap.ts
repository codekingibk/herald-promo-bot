import type { MetadataRoute } from "next";

function baseUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://herald-bot.vercel.app").replace(/\/+$/, "");
}

export default function sitemap(): MetadataRoute.Sitemap {
  const base = baseUrl();
  return [
    {
      url: `${base}/privacy`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.3,
    },
  ];
}
