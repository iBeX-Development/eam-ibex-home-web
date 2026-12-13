import { copyFile, mkdir } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
await mkdir(new URL('server/', dist), { recursive: true });
await mkdir(new URL('.openai/', dist), { recursive: true });
await Promise.all([
  copyFile(new URL('../server/index.js', import.meta.url), new URL('server/index.js', dist)),
  copyFile(new URL('../server/workspace.js', import.meta.url), new URL('server/workspace.js', dist)),
  copyFile(new URL('../server/ai-receipt.js', import.meta.url), new URL('server/ai-receipt.js', dist)),
  copyFile(new URL('../server/ai.js', import.meta.url), new URL('server/ai.js', dist)),
  copyFile(new URL('../server/ai-providers.js', import.meta.url), new URL('server/ai-providers.js', dist)),
  copyFile(new URL('../server/ai-evidence.js', import.meta.url), new URL('server/ai-evidence.js', dist)),
  copyFile(new URL('../server/wrangler.json', import.meta.url), new URL('server/wrangler.json', dist)),
  copyFile(new URL('../.openai/hosting.json', import.meta.url), new URL('.openai/hosting.json', dist)),
]);
