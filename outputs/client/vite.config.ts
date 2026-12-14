import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const { productName, shortName, version, buildId, buildTime } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const nativeVersion = process.env.AI4U_NATIVE_VERSION;

export default defineConfig({
  plugins: [react()],
  // System WebKit versions can lag the built-ins required by PDF.js 6.
  // Select its compatibility builds as a pair, without bundling a second worker.
  resolve: process.env.AI4U_WEBKIT === '1' ? {
    alias: [
      { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
      { find: /^pdfjs-dist\/build\/pdf\.worker\.min\.mjs(\?url)?$/, replacement: 'pdfjs-dist/legacy/build/pdf.worker.min.mjs$1' },
    ],
  } : undefined,
  define: {
    'import.meta.env.VITE_BRAND_LOGO_URL': JSON.stringify('/assets/ai4u-logo.svg?v=' + buildId),
    __APP_NAME__: JSON.stringify(productName),
    __APP_SHORT_NAME__: JSON.stringify(shortName),
    __APP_VERSION__: JSON.stringify(nativeVersion || version),
    __APP_BUILD__: JSON.stringify(nativeVersion ? 'Rust Native' : buildId),
    __APP_BUILD_TIME__: JSON.stringify(nativeVersion ? new Date().toISOString() : buildTime),
  },
  server: {
    host: '127.0.0.1',
    port: 4317,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4318' },
  },
});
