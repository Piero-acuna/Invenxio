import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// El código ya se divide por módulo (React.lazy en InventorySystem.jsx) y las
// librerías pesadas (jsPDF, xlsx, zxing) se importan bajo demanda.
export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2020",
    sourcemap: false,
    chunkSizeWarningLimit: 600,
  },
});
