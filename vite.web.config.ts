import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig(({ isSsrBuild }) => ({
  root: isSsrBuild ? process.cwd() : path.resolve('src/web/ui'),
  base: '/',
  plugins: isSsrBuild ? [] : [react()],
  build: {
    emptyOutDir: true,
    outDir: path.resolve('dist-web', isSsrBuild ? 'server' : 'public'),
    target: isSsrBuild ? 'node22' : 'es2022',
    ...(isSsrBuild && { rollupOptions: { output: { format: 'cjs', entryFileNames: 'server.cjs', inlineDynamicImports: true } } }),
  },
}));
