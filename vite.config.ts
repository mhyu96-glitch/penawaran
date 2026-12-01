import { defineConfig } from "vite";
import dyadComponentTagger from "@dyad-sh/react-vite-component-tagger";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    dyadComponentTagger(),
    react(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // Tahap 4 — manualChunks: hanya vendor node_modules yang dipisah,
    // kode aplikasi (src/...) dibiarkan default supaya tidak ada chunk
    // aplikasi yang terpecah paksa. Bentuk fungsi: Rollup memanggilnya
    // per modul; return undefined = biarkan Rollup memutuskan (chunk
    // default / chunk halaman lazy).
    // chunkSizeWarningLimit 1000: batas default 500 kB sudah pasti
    // terlampaui chunk utama lama (2.076 kB); 1000 kB menandai peringatan
    // hanya bila chunk melewati 1 MB, masih berguna sebagai alarm.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (!id.includes("node_modules")) return undefined;
          // recharts + d3-* (d3 hanya dipakai lewat recharts di app ini,
          // tidak ada import d3 langsung di src/) — dipakai halaman Reports.
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) {
            return "charts-vendor";
          }
          // @supabase/supabase-js (+ auth-ui) — dipakai hampir semua halaman.
          if (id.includes("node_modules/@supabase/")) {
            return "supabase-vendor";
          }
          // react + react-dom + react-router (+ @remix-run/router dan
          // scheduler, runtime react) — dipakai semua halaman. Cocokkan
          // path persis node_modules/react/ agar tidak ikut menarik
          // react-query / react-hook-form / paket "react-*" lain.
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom") ||
            id.includes("node_modules/react-router") ||
            id.includes("node_modules/@remix-run/router") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "react-vendor";
          }
          // maps-vendor sengaja TIDAK dibuat: leaflet / react-leaflet
          // tidak ada di package.json dan tidak diimpor di src/.
          return undefined;
        },
      },
    },
  },
}));
