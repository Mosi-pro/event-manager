// Build der Website-Demo (eigenständig, ändert nichts an der eigentlichen App).
//   npx vite build --config vite.demo.config.js   →  web/dist-demo/
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  root: path.resolve(__dirname, 'demo'),
  base: './',
  plugins: [react()],
  resolve: { alias: { 'socket.io-client': path.resolve(__dirname, 'demo/socket-mock.js') } },
  build: {
    outDir: path.resolve(__dirname, 'dist-demo'),
    emptyOutDir: true,
    target: ['es2019', 'safari13', 'chrome80'],
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, 'demo/index.html'),
        phone: path.resolve(__dirname, 'demo/phone.html'),
        admin: path.resolve(__dirname, 'demo/admin.html'),
      },
    },
  },
});
