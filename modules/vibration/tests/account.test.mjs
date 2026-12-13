import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../server/index.js';
import { localProfileDatabase } from '../scripts/local-profile-db.mjs';

const site = 'https://site.example';

function accountCalls() {
  const PROFILE_DB = localProfileDatabase();
  return ({ id = 'user-a', origin = site, cookie = '', method = 'POST', path = '/api/account', payload } = {}) => {
    const headers = { origin, cookie };
    if (id) {
      headers['oai-authenticated-user-id'] = id;
      headers['oai-authenticated-user-email'] = id + '@example.test';
      headers['oai-authenticated-user-full-name'] = encodeURIComponent('Дорж');
      headers['oai-authenticated-user-full-name-encoding'] = 'percent-encoded-utf-8';
    }
    if (payload) headers['content-type'] = 'application/json';
    const request = new Request(site + path, { method, headers, body: payload && JSON.stringify(payload) });
    return worker.fetch(request, { PROFILE_DB, IBEX_OWNER_EMAIL: 'user-a@example.test' });
  };
}

test('verified site identities get isolated profiles and preferences', async () => {
  const request = accountCalls();
  const created = await request();
  assert.equal(created.status, 200);
  const first = await created.json();
  assert.equal(first.name, 'Дорж');
  assert.equal(first.owner, true);
  assert.deepEqual(first.roles, ['operator', 'analyst', 'admin']);
  assert.equal(first.lang, 'mn');
  assert.equal(first.signIns.length, 1);
  const cookie = created.headers.get('Set-Cookie').split(';')[0];
  const other = await (await request({ id: 'user-b', cookie })).json();
  assert.equal(other.email, 'user-b@example.test');
  assert.equal(other.owner, false);
  assert.deepEqual(other.roles, []);
  assert.notEqual(other.workspaceId, first.workspaceId);
  assert.equal((await request({ cookie, method: 'PATCH', payload: { lang: 'en', theme: 'dark' } })).status, 200);
  const updated = await (await request({ cookie })).json();
  assert.equal(updated.lang, 'en');
  assert.equal(updated.theme, 'dark');
  assert.equal(updated.signIns.length, 1);
  const unchanged = await (await request({ id: 'user-b', cookie })).json();
  assert.equal(unchanged.lang, 'mn');
  assert.equal(unchanged.theme, 'light');
  assert.equal(unchanged.signIns.length, 1);
  const nextSession = await (await request()).json();
  assert.equal(nextSession.signIns.length, 2);
  assert.equal(nextSession.createdAt, first.createdAt);
});

test('account APIs require identity and origin and delegate sign-out to Sites', async () => {
  const request = accountCalls();
  assert.equal((await request({ id: '' })).status, 401);
  assert.equal((await request({ origin: 'https://other.example' })).status, 403);
  const signedIn = await request();
  const cookie = signedIn.headers.get('Set-Cookie');
  assert.match(cookie, /Secure; HttpOnly; SameSite=Lax/);
  assert.equal((await request({ method: 'PATCH', payload: { lang: 'invalid' } })).status, 400);
  const signedOut = await request({ path: '/api/account/sign-out', cookie });
  assert.equal(signedOut.status, 303);
  assert.match(signedOut.headers.get('Location'), /^\/signout-with-chatgpt\?/);
  assert.match(signedOut.headers.get('Set-Cookie'), /Max-Age=0/);
});


test('the existing owner assigns member roles while an ordinary member cannot manage roles or use AI', async () => {
  const request = accountCalls();
  const profiles = await Promise.all([request(), request({ id: 'user-b' })]);
  assert.deepEqual(profiles.map(response => response.status), [200, 200]);
  const members = '/api/account/members';
  const ai = '/api/ai/settings/status';
  const setRole = (memberId, role, id) => request({ id, method: 'PATCH', path: members, payload: { memberId, role } });
  assert.equal((await request({ id: 'user-b', path: members })).status, 403);
  assert.equal((await request({ id: 'user-b', path: ai, payload: {} })).status, 403);
  assert.equal((await setRole('user-b', 'admin', 'user-b')).status, 403);
  assert.equal((await setRole('user-a', 'viewer')).status, 400);
  assert.equal((await setRole('user-b', 'unknown')).status, 400);
  assert.equal((await setRole('user-b', 'operator')).status, 200);
  assert.deepEqual((await (await request({ id: 'user-b' })).json()).roles, ['operator']);
  assert.equal((await request({ id: 'user-b', path: ai, payload: {} })).status, 403);
  const result = await (await setRole('user-b', 'analyst')).json();
  assert.equal(result.members.find(member => member.id === 'user-b').role, 'analyst');
  assert.deepEqual((await (await request({ id: 'user-b' })).json()).roles, ['operator', 'analyst']);
  assert.equal((await request({ id: 'user-b', path: ai, payload: {} })).status, 200);
  assert.equal((await setRole('user-b', 'viewer')).status, 200);
  assert.deepEqual((await (await request({ id: 'user-b' })).json()).roles, []);
});
