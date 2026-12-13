import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export const SERVER_PORT = Number(process.env.MAESTRO_PORT ?? 4317);

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  server: {
    port: 5317,
    strictPort: true,
    proxy: { "/ws": { target: `ws://127.0.0.1:${SERVER_PORT}`, ws: true } },
  },
  build: { outDir: "../../dist/web", emptyOutDir: true, target: "es2022" },
  test: { root: ".", include: ["src/**/*.test.ts", "evals/**/*.test.ts"] },
} as any);
