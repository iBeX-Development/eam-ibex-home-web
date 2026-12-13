import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(async ({ command, isPreview }) => {
  const plugins = [vue()];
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
        output: {
          manualChunks(id) {
            if (id.includes('plotly.js-basic-dist-min')) return 'plotly';
          },
        },
      },
    },
  };
});
