import type { MetadataRoute } from "next";
import { PITCH } from "@/lib/marketing/pages";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Max",
    short_name: "Max",
    description: PITCH,
    start_url: "/home",
    display: "standalone",
    background_color: "#f8f7f4",
    theme_color: "#f8f7f4",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
