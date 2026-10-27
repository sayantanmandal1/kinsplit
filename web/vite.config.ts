import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: { "/api": { target: process.env.E2E_API_ORIGIN || "http://127.0.0.1:3001", changeOrigin: false, rewrite: path => path.replace(/^\/api/, "") } } },
  build: { sourcemap: false }
});
