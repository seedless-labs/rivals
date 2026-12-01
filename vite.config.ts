import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// The page lives in web/. In dev, FPL goes through the deployed edge proxy; in prod it is same origin.
export default defineConfig({
  root: "web",
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022" },
  plugins: [nodePolyfills({ include: ["buffer", "process", "crypto", "stream", "util", "events"], globals: { Buffer: true, process: true } })],
  server: { proxy: { "/api/fpl": { target: "https://fantasy.premierleague.com", changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/fpl/, "/api"), headers: { "user-agent": "Mozilla/5.0" } } } },
});
