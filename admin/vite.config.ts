import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "/admin/",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: { main: "index.html", approve: "approve.html" } },
  },
  // API_PROXY is set by the local dev stack (docker compose); outside it the API runs on localhost:8080.
  server: { proxy: { "/api": process.env.API_PROXY ?? "http://localhost:8080", "/assets": process.env.API_PROXY ?? "http://localhost:8080" } },
});
