import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/admin/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { input: { main: "index.html", approve: "approve.html" } } },
  server: { proxy: { "/api": "http://localhost:8080", "/assets": "http://localhost:8080" } },
});
