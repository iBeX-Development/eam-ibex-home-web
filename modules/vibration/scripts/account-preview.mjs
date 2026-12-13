import { randomBytes } from 'node:crypto';
import worker from '../server/index.js';
import { localProfileDatabase } from './local-profile-db.mjs';

export function accountPreview() {
  const PROFILE_DB = localProfileDatabase();
  const env = { PROFILE_DB, IBEX_OWNER_EMAIL: 'preview@example.test', IBEX_AI_KEY_ENCRYPTION: randomBytes(32).toString('base64') };
  return {
    name: 'account-preview',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const origin = request.headers.origin || 'http://' + request.headers.host;
        const url = new URL(request.url, origin);
        const path = url.pathname;
        if (['/signin-with-chatgpt', '/signout-with-chatgpt'].includes(path)) {
          const target = new URL(url.searchParams.get('return_to') || '/', origin);
          const enabled = path === '/signin-with-chatgpt';
          response.writeHead(303, {
            Location: target.origin === origin ? target.pathname + target.search + target.hash : '/',
            'Set-Cookie': 'ibex_preview=' + (enabled ? '1' : '0') + '; Path=/; HttpOnly; SameSite=Lax',
          });
          response.end();
          return;
        }
        if (!path.startsWith('/api/account') && !path.startsWith('/api/ai/')) return next();
        const headers = new Headers({ origin });
        if (request.headers.cookie) headers.set('cookie', request.headers.cookie);
        if (request.headers['content-type']) headers.set('content-type', request.headers['content-type']);
        if (request.headers.cookie?.split(';').some(value => value.trim() === 'ibex_preview=1')) {
          headers.set('oai-authenticated-user-id', 'preview-user');
          headers.set('oai-authenticated-user-email', 'preview@example.test');
          headers.set('oai-authenticated-user-full-name-encoding', 'percent-encoded-utf-8');
          headers.set('oai-authenticated-user-full-name', encodeURIComponent('Туршилтын хэрэглэгч'));
        }
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const result = await worker.fetch(new Request(url, { method: request.method, headers, body }), env);
        response.writeHead(result.status, Object.fromEntries(result.headers));
        response.end(Buffer.from(await result.arrayBuffer()));
      });
    },
  };
}
