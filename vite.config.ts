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
    // manualChunks DIHAPUS 2026-12-02: pemisahan recharts/d3 ke chunk
    // "charts-vendor" menyebabkan crash startup di production —
    // "ReferenceError: Cannot access 'S' before initialization" di
    // charts-vendor.js (TDZ akibat urutan inisialisasi antar-chunk yang
    // dibuat Rollup dari circular import recharts). Akibatnya aplikasi
    // tampil halaman putih kosong di penawaran.pages.dev maupun
    // borneoetam.online. Build lama tanpa manualChunks (satu chunk utama)
    // terbukti tampil normal, jadi kembali ke chunking default Vite.
    // Jangan aktifkan lagi manualChunks tanpa menguji render halaman
    // utama di deployment Pages.
    chunkSizeWarningLimit: 1000,
  },
}));
