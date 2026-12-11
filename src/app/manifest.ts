import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  return {
    name: "POS Grosir",
    short_name: "POS Grosir",
    start_url: `${base}/kasir`,
    scope: `${base}/`,
    display: "fullscreen",
    display_override: ["fullscreen", "standalone"],
    background_color: "#f8fafc",
    theme_color: "#0f172a",
    lang: "id",
    icons: [
      {
        src: `${base}/icons/icon-192.png`,
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: `${base}/icons/icon-512.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
