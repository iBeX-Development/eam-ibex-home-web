import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import vue from '@vitejs/plugin-vue';

export default defineConfig(async ({ command, isPreview }) => {
  const plugins = [vue(), {
    name: 'virtual-report-font',
    resolveId(id) { if (id === 'virtual:report-font') return '\0virtual:report-font'; },
    load(id) {
      if (id !== '\0virtual:report-font') return;
      // The simulator forbids fetch, including during PDF creation.
      const font = readFileSync(new URL('./public/fonts/NotoSans-Regular.ttf', import.meta.url)).toString('base64');
      return 'export default "' + font + '"';
    },
  }];
  if (command === 'serve' && !isPreview) {
    const { accountPreview } = await import('./scripts/account-preview.mjs');
    plugins.push(accountPreview());
  }
  return {
    plugins,
    server: { allowedHosts: ['terminal.local'] },
    worker: { format: 'es' },
    build: {
      outDir: 'dist/client',
      target: 'es2022',
      chunkSizeWarningLimit: 1350,
      rollupOptions: {
        input: { index: 'index.html', virtual: 'virtual.html' },
        output: {
          manualChunks(id) {
            if (id.includes('plotly.js-basic-dist-min')) return 'plotly';
          },
        },
      },
    },
  };
});
