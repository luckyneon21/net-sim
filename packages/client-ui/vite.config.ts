// packages/client-ui/vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  // относительные пути ассетов — Electron грузит dist/index.html через file://
  base: "./",
  // curriculum/ и scenarios/ лежат в корне репо — отдаём их в бандл как ассеты
  server: {
    fs: { allow: [resolve(HERE, "..", "..")] },
  },
  resolve: {
    alias: {
      "@net-sim/contracts": resolve(HERE, "..", "contracts", "src", "index.ts"),
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
