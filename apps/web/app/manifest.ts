import type { MetadataRoute } from "next"

// Lets a tablet keep the software as a home-screen icon that opens without the
// browser's address bar. The tablet's own clock and battery bar stays.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Mrmpl Dashboard",
    short_name: "MRMPL",
    description: "Mrmpl Production Dashboard",
    start_url: "/home",
    scope: "/",
    display: "standalone",
    theme_color: "#006a49",
    background_color: "#ffffff",
    icons: [
      { src: "/app-icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app-icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/app-icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  }
}
