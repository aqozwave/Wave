import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Proxy compartido: browser → Vite → API (dev y `npm start` / preview). */
const apiProxy = {
  "/api": {
    target: "http://localhost:3000",
    changeOrigin: true,
  },
  // Fotos de perfil y otros archivos bajo /uploads.
  "/uploads": {
    target: "http://localhost:3000",
    changeOrigin: true,
  },
} as const;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { ...apiProxy },
  },
  // `vite preview` (npm start web) también necesita el proxy a la API.
  preview: {
    port: 5173,
    proxy: { ...apiProxy },
  },
});
