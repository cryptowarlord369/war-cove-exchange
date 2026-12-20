import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/war-cove-exchange/' : '/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/bitunix-api': {
        target: 'https://fapi.bitunix.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/bitunix-api/, ''),
        secure: true,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/bitunix-api': {
        target: 'https://fapi.bitunix.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/bitunix-api/, ''),
        secure: true,
      },
    },
  },
});
