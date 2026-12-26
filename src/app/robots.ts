import type { MetadataRoute } from "next";

function baseUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://herald-bot.vercel.app").replace(/\/+$/, "");
}

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/privacy", disallow: "/" }],
    sitemap: `${baseUrl()}/sitemap.xml`,
  };
}
