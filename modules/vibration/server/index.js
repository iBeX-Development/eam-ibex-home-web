import { standardReviews } from './standard-reviews.js';
import { handleAi } from './ai.js';
import { changeWorkspaceRole, workspaceAccess, workspaceMembers, workspaceProfile } from './workspace.js';

const sessionCookie = '__Host-ibex_vibration_session';
const cookieAttributes = '; Path=/; Secure; HttpOnly; SameSite=Lax';

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function visitor(request) {
  const userId = request.headers.get('oai-authenticated-user-id');
  if (!userId) return null;
  const email = request.headers.get('oai-authenticated-user-email') || '';
  let name = request.headers.get('oai-authenticated-user-full-name') || '';
  if (name && request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(name); } catch { name = ''; }
  }
  return { userId, email, name: name.trim() || email };
}

function readSession(request) {
  const value = (request.headers.get('cookie') || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1);
  return /^[0-9a-f-]{36}$/i.test(value || '') ? value : null;
}

async function getAccount(request, env, user) {
  const db = env.PROFILE_DB;
  const previous = readSession(request);
  const session = previous || crypto.randomUUID();
  const time = new Date().toISOString();
  const [, , profile, signIns] = await db.batch([
    db.prepare('INSERT INTO vibration_user_profiles (user_id, created_at, display_name) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET display_name = excluded.display_name')
      .bind(user.userId, time, user.name),
    db.prepare('INSERT INTO vibration_user_sign_ins (user_id, session_id, signed_in_at) VALUES (?, ?, ?) ON CONFLICT (user_id, session_id) DO NOTHING').bind(user.userId, session, time),
    db.prepare('SELECT lang, theme, created_at AS "createdAt" FROM vibration_user_profiles WHERE user_id = ?').bind(user.userId),
    db.prepare('SELECT signed_in_at AS "signedInAt" FROM vibration_user_sign_ins WHERE user_id = ? ORDER BY signed_in_at DESC LIMIT 10').bind(user.userId),
  ]);
  const headers = previous ? {} : { 'Set-Cookie': sessionCookie + '=' + session + cookieAttributes };
  const workspace = await workspaceProfile(user, await workspaceAccess(env, user, { provision: true }));
  return json({ name: user.name, email: user.email, ...workspace, ...profile.results[0], signIns: signIns.results }, 200, headers);
}

async function savePreferences(request, db, user) {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().startsWith('application/json')) return json({ code: 'PREFERENCES_INVALID' }, 415);
  const body = await request.json().catch(() => null);
  const { lang = null, theme = null } = body ?? {};
  if ((lang === null && theme === null) || (lang !== null && !['mn', 'en'].includes(lang))
    || (theme !== null && !['light', 'dark'].includes(theme))) return json({ code: 'PREFERENCES_INVALID' }, 400);
  const { meta } = await db.prepare('UPDATE vibration_user_profiles SET lang = COALESCE(?, lang), theme = COALESCE(?, theme) WHERE user_id = ?')
    .bind(lang, theme, user.userId).run();
  if (!meta.changes) return json({ code: 'ACCOUNT_REQUIRED' }, 409);
  return json({ saved: true });
}

const vibrationWorker = {
  fetch(request, env) {
    return handleVibrationRequest(request, env, visitor(request));
  },
};

export default vibrationWorker;

export async function handleVibrationRequest(request, env, user) {
  const url = new URL(request.url);
  const ai = url.pathname.startsWith('/api/ai/');
  if (!ai && !url.pathname.startsWith('/api/account')) return env.ASSETS.fetch(request);
  if (request.headers.get('origin') !== url.origin) return json({ code: 'ORIGIN_REJECTED' }, 403);
  if (!user) return json({ code: 'SIGN_IN_REQUIRED' }, 401);
  if (url.pathname === '/api/account/sign-out' && request.method === 'POST') {
    return new Response(null, { status: 303, headers: {
      Location: '/signout-with-chatgpt?return_to=%2F', 'Cache-Control': 'no-store',
      'Set-Cookie': sessionCookie + '=' + cookieAttributes + '; Max-Age=0',
    } });
  }
  try {
    if (url.pathname === '/api/account/standard-reviews') {
      return await standardReviews(request,env,user,await workspaceAccess(env,user),json);
    }
    if (ai || url.pathname === '/api/account/members') {
      const access = await workspaceAccess(env, user);
      if (ai) {
        if (!access.roles.includes('analyst')) return json({ code: 'AI_ACCESS_REQUIRED' }, 403);
        return await handleAi(request, url.pathname, env, user.userId, json);
      }
      if (!access.owner) return json({ code: 'ACCESS_DENIED' }, 403);
      if (request.method === 'POST') return json({ members: await workspaceMembers(env.PROFILE_DB) });
      if (request.method === 'PATCH') {
        if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ code: 'ROLE_INVALID' }, 415);
        const body = await request.json().catch(() => null);
        if (!body || !await changeWorkspaceRole(env.PROFILE_DB, user.userId, body)) return json({ code: 'ROLE_INVALID' }, 400);
        return json({ members: await workspaceMembers(env.PROFILE_DB) });
      }
      return json({ code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST, PATCH' });
    }
    if (url.pathname !== '/api/account') return json({ code: 'NOT_FOUND' }, 404);
    if (request.method === 'POST') return await getAccount(request, env, user);
    if (request.method === 'PATCH') return await savePreferences(request, env.PROFILE_DB, user);
    return json({ code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST, PATCH' });
  } catch (error) {
    console.error('Account storage error', error.name);
    return json({ code: 'ACCOUNT_UNAVAILABLE' }, 503);
  }
}
