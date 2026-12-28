import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { createHash } from 'node:crypto';

export default defineConfig({
  plugins: [react(), {
    name: 'bluewing-production-csp', apply: 'build',
    transformIndexHtml(html) {
      const hashes = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
        .filter(m => m[1].trim()).map(m => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
      const policy = `default-src 'none'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'`;
      return { html, tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }] };
    },
  }],
  root: path.join(__dirname, 'src/renderer'),
  base: './',
  build: {
    outDir: path.join(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    // Load the shared desktop theme once. A panel's first visit then needs
    // only its JavaScript, and standalone UI fixtures use the same cascade.
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // qrMedia imports both codecs on demand. Don't pull them into the startup vendor bundle.
          if (id.includes('/node_modules/jsqr/') || id.includes('/node_modules/qrcode-generator/')) return;
          if (id.includes('/node_modules/')) return id.includes('/lucide-react/') ? 'icons' : 'vendor';
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.join(__dirname, 'src/renderer'),
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1'],
  },
});
