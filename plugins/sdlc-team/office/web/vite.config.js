import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` proxies the API to a running office server (sdlc-office --port 4777).
export default defineConfig({
  plugins: [react()],
  base: '/',
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://127.0.0.1:4777' } },
  build: {
    outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1400,
    rollupOptions: { output: { manualChunks: { three: ['three', '@react-three/fiber', '@react-three/drei'] } } }
  }
});
