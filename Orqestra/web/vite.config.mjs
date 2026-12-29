import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const target = process.env.ORQESTRA_DEV_API ?? 'http://127.0.0.1:3001';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/dashboard/',
  plugins: [react(), tailwind()],
  build: { outDir: '../dist/dashboard', emptyOutDir: true },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: Object.fromEntries(['/auth', '/protected', '/workflows', '/executions', '/ops', '/ready', '/live', '/health', '/openapi.json']
      .map(route => [route, target]))
  }
});
