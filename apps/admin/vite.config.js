import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The built site is served by the backend at /admin, so assets live under /admin/.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  build: { outDir: '../api/public/admin', emptyOutDir: true },
  server: { port: 5173, proxy: { '/admin/api': 'http://localhost:4000', '/auth': 'http://localhost:4000', '/me': 'http://localhost:4000', '/socket.io': { target: 'http://localhost:4000', ws: true } } },
});
