import { defineConfig } from "vite";
export default defineConfig({ server: { port: 5173, strictPort: true }, preview: { port: 4173, strictPort: true },
  build: { chunkSizeWarningLimit: 1000 } }); // three.js alone is ~600 kB

