import { defineConfig } from "vite";

// The built app is served by PocketBase from ../pb_public.
export default defineConfig({
  build: { outDir: "../pb_public", emptyOutDir: true },
  server: { proxy: { "/api": "http://127.0.0.1:8090" } },
});
