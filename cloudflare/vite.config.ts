import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// The existing apps/web Vite/Remix build remains unchanged. This second build
// packages its SSR module and exact browser output into Cloudflare Build Output.
export default defineConfig({
  publicDir: "./generated/public",
  plugins: [cloudflare()],
  resolve: {
    // Remix uses these web-standard runtime exports; never load a Node HTTP server.
    alias: { "@remix-run/node": "@remix-run/server-runtime" },
  },
  build: { sourcemap: true },
});
