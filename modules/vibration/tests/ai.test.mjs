import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import worker from '../server/index.js';
import { localProfileDatabase } from '../scripts/local-profile-db.mjs';

const site = 'https://site.example';
const scopeHash = 'a'.repeat(64);
const testKey = 'example-fixture-key';
const settings = { provider: 'openai', model: 'fixture-text', apiKey: testKey, revision: null };
const observations = { observations: [{ text: 'The cited value is a spectrum peak.', refs: ['E1'] }],
  limitations: ['Calibration is unverified.'], nextChecks: ['Confirm shaft speed.'] };
const channel = { axis: 'Radial', quantity: 'acceleration', rpm: 600, rpmSource: 'csv', recordId: 'private-record',
  calibrated: false, bearingMarkers: [{ name: 'BPFI', hz: 60, source: 'private-catalogue' }],
  rows: [{ ref: 'E1', kind: 'peak', method: 'fft', unit: 'm/s² peak', value: .214, frequency: 59.25, fileName: 'private-file' }] };
const fixtureResponses = {
  openai: content => ({ output: [{ type: 'message', content: [{ type: 'output_text', text: content }] }] }),
  anthropic: content => ({ content: [{ type: 'text', text: content }] }),
  gemini: content => ({ candidates: [{ content: { parts: [{ text: content }] } }] }),
  deepseek: content => ({ choices: [{ message: { content } }] }),
};
function fixture(key = randomBytes(32).toString('base64')) {
  const env = { PROFILE_DB: localProfileDatabase(), IBEX_AI_KEY_ENCRYPTION: key };
  for (const id of ['A', 'B']) {
    env.PROFILE_DB.prepare('INSERT INTO vibration_user_profiles (user_id, created_at) VALUES (?, ?)').bind(id, '2026-12-12').run();
    env.PROFILE_DB.prepare('INSERT INTO vibration_workspace_roles (user_id, role) VALUES (?, ?)').bind(id, 'analyst').run();
  }
  return { env, call: async (action, body = {}, { user = 'A', origin = site } = {}) => {
    const headers = { origin, 'content-type': 'application/json', ...(user && { 'oai-authenticated-user-id': user }) };
    const response = await worker.fetch(new Request(site + '/api/ai/' + action, {
      method: 'POST', body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }), headers,
    }), env);
    return { status: response.status, payload: await response.json(), headers: response.headers };
  } };
}

test('AI settings isolate identities, encrypt keys and validate model changes before using them', async t => {
  const { call, env } = fixture();
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, options });
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'fixture-text' }, { id: '../invalid' }] });
    if (JSON.parse(options.body).model === 'unavailable') return Response.json({ error: testKey }, { status: 404 });
    return Response.json(fixtureResponses.openai('OK'));
  });
  assert.equal((await call('settings/status', {}, { user: '' })).status, 401);
  assert.equal((await call('settings/status', {}, { origin: 'https://other.example' })).status, 403);
  assert.equal((await fixture('').call('settings/status')).payload.available, false);
  const initial = await call('settings/status');
  assert.equal(initial.payload.config, null);
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.equal(initial.payload.available, true);
  assert.deepEqual((await call('settings/models', { ...settings, endpoint: 'https://other.example' })).payload.models, ['fixture-text']);
  assert.equal(sent[0].url, 'https://api.openai.com/v1/models');
  assert.equal(sent[0].options.redirect, 'error');

  const { payload: saved } = await call('settings/save', settings);
  assert.equal(saved.config.model, settings.model);
  assert.ok(!JSON.stringify(saved).includes(testKey));
  const { results } = env.PROFILE_DB.prepare('SELECT encrypted_key FROM vibration_ai_settings WHERE user_id = ?').bind('A').all();
  assert.match(results[0].encrypted_key, /^[A-Za-z0-9+/]+\.[A-Za-z0-9+/]+=*$/);
  assert.ok(!results[0].encrypted_key.includes(testKey));
  assert.equal((await call('settings/status', {}, { user: 'B' })).payload.config, null);
  const revision = saved.config.revision;
  const rejected = await call('settings/save', { ...settings, revision, model: 'unavailable', apiKey: '' });
  assert.deepEqual(rejected.payload, { code: 'AI_PROVIDER_MODEL' });
  assert.equal((await call('settings/status')).payload.config.revision, revision);
  assert.equal((await call('settings/models', { ...settings, revision, provider: 'deepseek', apiKey: '' })).payload.code, 'AI_KEY_REQUIRED');
  assert.equal((await call('settings/remove', { revision: null })).payload.code, 'AI_SETTINGS_CHANGED');
  assert.deepEqual((await call('settings/remove', { revision })).payload, { config: null });
  assert.equal((await call('settings/status')).payload.config, null);
});

for (const [provider, root, route, header] of [
  ['openai', 'https://api.openai.com/v1', '/responses', 'Authorization'],
  ['anthropic', 'https://api.anthropic.com/v1', '/messages', 'x-api-key'],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta', '/models/fixture-text:generateContent', 'x-goog-api-key'],
  ['deepseek', 'https://api.deepseek.com', '/chat/completions', 'Authorization'],
]) {
  test(provider + ' receives only projected vibration evidence and uses the saved model', async t => {
    const { call } = fixture();
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      sent.push({ url, options });
      const content = sent.length === 1 ? 'OK' : JSON.stringify(observations);
      return Response.json(fixtureResponses[provider](content));
    });
    const { payload: saved } = await call('settings/save', { ...settings, provider });
    const requestId = crypto.randomUUID(), revision = saved.config.revision;
    const body = { revision, requestId, lang: 'en', scopeHash, channels: [channel], provider: 'other', model: 'other', apiKey: 'other' };
    const result = await call('interpret', body);
    assert.equal(result.status, 200);
    assert.equal(result.payload.model, settings.model);
    assert.equal(result.payload.provider, provider);
    assert.deepEqual(result.payload.observations, observations.observations);
    assert.match(result.payload.evidenceHash, /^[a-f0-9]{64}$/);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].url, root + route);
    assert.equal(sent[1].options.headers[header], header === 'Authorization' ? 'Bearer ' + testKey : testKey);
    const wire = JSON.parse(sent[1].options.body);
    if (provider === 'openai') assert.equal(wire.store, false);
    const summary = JSON.parse(wire.input ?? wire.messages?.at(-1).content ?? wire.contents[0].parts[0].text);
    assert.deepEqual(summary.channels[0].evidence[0], { ref: 'E1', method: 'fft', metric: 'peak', value: .214, unit: 'm/s² peak', frequency: 59.25 });
    assert.ok(!sent[1].options.body.includes('private-'));
    assert.ok(!sent[1].options.body.includes('other'));
    const { receipt, ...signedData } = result.payload;
    const verification = { receipt, scopeHash, channels: [channel] };
    assert.deepEqual((await call('verify', verification)).payload, signedData);
    assert.equal((await call('verify', verification, { user: 'B' })).payload.code, 'AI_RECEIPT_INVALID');
    assert.equal((await call('verify', { ...verification, scopeHash: 'b'.repeat(64) })).payload.code, 'AI_RECEIPT_INVALID');
    const altered = { ...channel, rows: [{ ...channel.rows[0], value: .215 }] };
    assert.equal((await call('verify', { ...verification, channels: [altered] })).payload.code, 'AI_RECEIPT_INVALID');
    const [version, payload, signature] = receipt.split('.');
    const changed = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    assert.equal((await call('verify', { ...verification, receipt: [version, payload, changed].join('.') })).payload.code, 'AI_RECEIPT_INVALID');
    assert.equal((await call('interpret', body)).status, 429);
    assert.equal((await call('interpret', { ...body, channels: [{ ...channel, rows: [channel.rows[0], channel.rows[0]] }] })).status, 422);
    assert.equal(sent.length, 2);
  });
}

test('invented evidence references and numeric claims from a model cannot enter a report', async t => {
  const { call } = fixture();
  let content = 'OK';
  t.mock.method(globalThis, 'fetch', async () => Response.json(fixtureResponses.openai(content)));
  const { payload: saved } = await call('settings/save', settings);
  const body = { revision: saved.config.revision, lang: 'en', scopeHash, channels: [channel] };
  for (const item of [{ text: 'A peak.', refs: ['E2'] }, { text: 'A peak at 999 Hz.', refs: ['E1'] }]) {
    content = JSON.stringify({ ...observations, observations: [item] });
    assert.deepEqual((await call('interpret', body)).payload, { code: 'AI_MODEL_OUTPUT_INVALID' });
  }
});
