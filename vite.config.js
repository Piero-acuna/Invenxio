import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Identificador del despliegue (commit de Vercel): cada error informado dice en qué versión ocurrió.
const release = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.VITE_APP_RELEASE': JSON.stringify(release),
  },
  server: {
    host: true
  },
  build: {
    // PERF-05: Optimización de bundle para producción.
    // Code-splitting manual para separar dependencias pesadas del bundle
    // principal — se cargan solo cuando se necesitan (navegación lazy).
    rollupOptions: {
      output: {
        // Vite 8 (Rolldown) requiere que manualChunks sea una función.
        manualChunks(id) {
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/@supabase')) {
            return 'vendor-supabase';
          }
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
            return 'vendor-charts';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
        },
      },
    },
    // Subir el límite de aviso para chunks grandes a 600KB (los de xlsx/jspdf
    // se cargan dinámicamente tras PERF-02, así que no deberían alcanzarlo).
    chunkSizeWarningLimit: 600,
  },
})
