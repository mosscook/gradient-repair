import { defineConfig } from "vite";

export default defineConfig({
  build: { target: "safari16", chunkSizeWarningLimit: 900 },
});
