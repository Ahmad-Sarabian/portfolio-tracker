import { webcrypto } from 'node:crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

// برخی نسخه‌های Node هنگام مینی‌فای‌کردن Service Worker (توسط workbox/serialize-javascript)
// به crypto.getRandomValues سراسری نیاز دارند؛ در Node 18 این مقدار در بافت CJS همیشه تعریف نشده است.
if (typeof (globalThis as { crypto?: unknown }).crypto === 'undefined') {
  (globalThis as { crypto?: unknown }).crypto = webcrypto;
}

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // مینی‌فای کردن Service Worker توسط terser در ورکر تردها روی Node 18 به crypto سراسری نیاز دارد
      // که در ورکر تعریف نشده است؛ بنابراین SW بدون terser (حالت توسعهٔ workbox) ساخته می‌شود
      // و لاگ‌های توسعهٔ آن با disableDevLogs خاموش است. کد برنامهٔ اصلی همچنان کامل مینی‌فای می‌شود.
      mode: 'development',
      includeAssets: ['favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'],
      manifest: {
        name: 'رهگیر پرتفوی — مدیریت سرمایه‌گذاری بازار ایران',
        short_name: 'رهگیر پرتفوی',
        description: 'ثبت و تحلیل پرتفوی سرمایه‌گذاری در بازار سرمایه ایران؛ کاملاً محلی، بدون ثبت‌نام و قابل استفاده در حالت آفلاین.',
        lang: 'fa',
        dir: 'rtl',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#0d2a33',
        background_color: '#f5f2ea',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        disableDevLogs: true,
        // داده‌های بازار هرگز در Service Worker کش نمی‌شوند؛ فقط پوسته برنامه برای اجرای آفلاین نگهداری می‌شود.
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173, host: '127.0.0.1' },
  preview: { port: 4173, host: '127.0.0.1' },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          charts: ['recharts'],
          db: ['dexie', 'dexie-react-hooks'],
          excel: ['write-excel-file', 'read-excel-file'],
        },
      },
    },
  },
});
