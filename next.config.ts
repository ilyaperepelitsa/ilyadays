import type { NextConfig } from "next";
import mediaAliases from "./art/media/aliases.json";
import { ONIGIRI_RECIPES, ONIGIRI_METHODS, integratedDestination } from "./src/lib/food/integrated-recipes.mjs";
import { fileVersion } from "./scripts/file-version.mjs";
import { STOIC_PAGES, stoicPath } from "./src/lib/stoic-seo.mjs";

// The Istanbul bundle keeps its file names; each URL carries its content hash so browsers can keep it for a year
// (scripts/write-offline-catalog.mjs saves the same URLs for offline use).
const istanbul = (file: string) => fileVersion(`${process.cwd()}/public/apps/istanbul/${file}`);

// Old static-site URLs (ilyadays.com/food/*.html etc.) keep working: permanent 301s to the new routes.
const legacy = [
  { source: "/travel/turkey-yacht-food/sashimi", destination: "/food/yacht-sashimi" },
  { source: "/ru/travel/turkey-yacht-food/sashimi", destination: "/ru/food/yacht-sashimi" },
  { source: "/index.html", destination: "/" },
  { source: "/food/index.html", destination: "/food" },
  { source: "/travel/index.html", destination: "/travel" },
  { source: "/travel/istanbul/index.html", destination: "/travel/istanbul" },
  { source: "/food/king-oyster-tempura", destination: "/food/oyster-mushroom-tempura" },
  { source: "/ru/food/king-oyster-tempura", destination: "/ru/food/oyster-mushroom-tempura" },
  { source: "/food/king-oyster-tempura.html", destination: "/food/oyster-mushroom-tempura" },
  { source: "/ru/food/king-oyster-tempura.html", destination: "/ru/food/oyster-mushroom-tempura" },
  { source: "/food/onigiri-shop-fillings", destination: "/food/onigiri" },
  { source: "/ru/food/onigiri-shop-fillings", destination: "/ru/food/onigiri" },
  { source: "/ru/food/onigiri-shop-fillings.html", destination: "/ru/food/onigiri" },
  { source: "/food/:slug([a-z0-9-]+)\\.html", destination: "/food/:slug" },
  // Pictures and the PDF moved from /food/<dir> to /media/<dir>; old link previews point at /food/share/*.jpg.
  { source: "/food/:dir(illustrations|share|assets|photos)/:path*", destination: "/media/:dir/:path*" },
  { source: "/food/icons/:path*", destination: "/icons/:path*" },
  // English lives at the root; /en/* is never a page.
  { source: "/en", destination: "/" },
  { source: "/en/:path*", destination: "/:path*" },
];

// These basic filling pages were briefly published during an incorrect split of the shop recipes.
const supersededFillings = [
  "salted-salmon-onigiri", "okaka-onigiri", "tuna-mayo-onigiri",
  "umeboshi-onigiri", "spicy-tuna-mayo-onigiri", "kimchi-cheese-onigiri",
].flatMap((slug) => ["", "/ru"].map((lang) => ({
  source: `${lang}/food/${slug}`, destination: `${lang}/food/onigiri`,
})));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  distDir: process.env.NODE_ENV === "development" && process.env.AURELIUS_LOCAL_SERVICE === "1" ? (process.env.AURELIUS_TEST === "1" ? ".next-aurelius-test" : ".next-aurelius") : ".next",
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  images: { unoptimized: true },
  env: {
    NEXT_PUBLIC_FITNESS_VERSION: process.env.VERCEL_GIT_COMMIT_SHA ||
      ["src/lib/fitness/equipment-categories.mjs", "src/components/fitness/gyms/Inventory.tsx",
        "src/components/fitness/program/GymOptions.tsx", "src/components/fitness/GymUpgrade.tsx",
        "src/lib/fitness/legacy-equipment.mjs", "public/sw.js"].map(path => fileVersion(path)).join(""),
    NEXT_PUBLIC_ISTANBUL_JS_V: istanbul("app.js"),
    NEXT_PUBLIC_ISTANBUL_CSS_V: istanbul("app.css"),
    NEXT_PUBLIC_ISTANBUL_MAP_V: istanbul("mapdata.json"),
  },
  experimental: {
    globalNotFound: true,
    optimizePackageImports: ["@supabase/supabase-js"],
  },

  async rewrites() {
    // The static Stoic pages are served with a head for their language (title, description, canonical, hreflang, link
    // preview, JSON-LD; src/lib/stoic-seo.mjs), built by src/app/stoic-html/[lang]/[page]. Checked before the public files;
    // the URL in the browser stays /apps/…. ?lang=ru goes to the Russian copy, listed first; any other request to English.
    const stoic = Object.entries(STOIC_PAGES).flatMap(([page, entry]) => [
      ...(entry.langs.includes("ru")
        ? [{ source: stoicPath(page), has: [{ type: "query" as const, key: "lang", value: "ru" }], destination: `/stoic-html/ru/${page}` }] : []),
      { source: stoicPath(page), destination: `/stoic-html/en/${page}` },
    ]);
    return {
      beforeFiles: stoic,
      // Explicit loopback development mode only; private text can never be proxied by a production build.
      afterFiles: process.env.NODE_ENV === "development" && process.env.AURELIUS_LOCAL_SERVICE === "1"
        ? [{ source: "/api/aurelius/:path*", destination: `http://127.0.0.1:${Number(process.env.AURELIUS_API_PORT || 8766)}/:path*` }] : [],
      fallback: [],
    };
  },

  async redirects() {
    return [
      ...[...ONIGIRI_RECIPES,...ONIGIRI_METHODS,'sous-vide-salmon'].flatMap(slug=>['','/ru'].flatMap(lang=>['','.html'].map(ext=>({
        source:`${lang}/food/${slug}${ext}`,destination:`${lang}/food${integratedDestination(slug)}`,statusCode:301 as const,
      })))),
      // Stoicism is the Stoic Constitution (a static page). The old five-lesson workbench draft stays at /stoicism only
      // in the private loopback workbench (scripts/aurelius-dev.mjs), whose tests use it. Temporary, so it can change.
      ...(process.env.AURELIUS_LOCAL_SERVICE === "1" ? [] : [
        { source: "/stoicism", destination: "/apps/stoic-constitution.html?lang=en", statusCode: 307 as const },
        { source: "/ru/stoicism", destination: "/apps/stoic-constitution.html?lang=ru", statusCode: 307 as const },
      ]),
      ...legacy.map((r) => ({ ...r, statusCode: 301 as const })),
      ...supersededFillings.map((r) => ({ ...r, statusCode: 301 as const })),
      ...Object.entries(mediaAliases).map(([from, to]) => ({
        source: `/media/${from}`, destination: `/media/${to}`, statusCode: 301 as const,
      })),
    ];
  },

  async headers() {
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), geolocation=(self), microphone=()" },
      { key: "X-DNS-Prefetch-Control", value: "on" },
      // Only the parts that cannot break the static pages' inline scripts: no <base> hijack, no plugins, no framing.
      { key: "Content-Security-Policy", value: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'" },
    ];
    // A URL with `?v=<content hash>` never changes, so a phone keeps it for a year and never asks again (no data on
    // roaming). The same file without `?v=` keeps its name when regenerated, so it is cached for a day.
    const media = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];
    const forever = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
    const versioned = [{ type: "query" as const, key: "v" }];
    return [
      { source: "/(.*)", headers: security },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
      { source: "/offline-catalog.json", headers: [{ key: "Cache-Control", value: "no-cache" }] },
      { source: "/offline-assets.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
      { source: "/media/:path*", headers: media },
      { source: "/media/:path*", has: versioned, headers: forever },
      { source: "/apps/:path*", has: versioned, headers: forever },
      { source: "/covers/:path*", headers: media },
      { source: "/share/:path*", headers: media },
      { source: "/icons/:path*", headers: media },
    ];
  },
};

export default nextConfig;
