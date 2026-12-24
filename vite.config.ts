import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', allowedHosts: true },
  build: { outDir: 'dist', sourcemap: false, rollupOptions: { output: { manualChunks(id) { if (id.includes('/three/build/three.core.js')) return 'three-core'; if (id.includes('/three/build/three.module.js')) return 'three-renderer'; } } } },
});
