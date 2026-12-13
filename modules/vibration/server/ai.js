import { aiError, aiProviders, generateText, limitedJson, listModels, validModelId } from './ai-providers.js';
import { signAiReceipt, validScopeHash, verifiedAiReceipt } from './ai-receipt.js';
import { analysisPrompt, checkInterpretation, prepareEvidence } from './ai-evidence.js';

const encode = value => new TextEncoder().encode(value);
const fromBase64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const toBase64 = value => btoa(String.fromCharCode(...new Uint8Array(value)));
const hex = value => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('');
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const readyKey = value => typeof value === 'string' && /^[\x21-\x7e]{4,1024}$/.test(value);

async function encryptionKey(env) {
  const raw = typeof env.IBEX_AI_KEY_ENCRYPTION === 'string' ? env.IBEX_AI_KEY_ENCRYPTION : '';
  if (!/^[A-Za-z0-9+/]{43}=$/.test(raw)) throw aiError('AI_STORAGE_UNAVAILABLE', 503);
  return crypto.subtle.importKey('raw', fromBase64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function keyContext(userId, provider, gateway, iv) {
  return { name: 'AES-GCM', iv, additionalData: encode(JSON.stringify([userId, provider, gateway])) };
}

async function encrypt(key, apiKey, userId, provider, gateway) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const value = await crypto.subtle.encrypt(keyContext(userId, provider, gateway, iv), key, encode(apiKey));
  return [toBase64(iv), toBase64(value)].join('.');
}

async function decrypt(key, saved, userId) {
  try {
    const [iv, value] = saved.encrypted_key.split('.').map(fromBase64);
    const result = await crypto.subtle.decrypt(keyContext(userId, saved.provider, saved.gateway, iv), key, value);
    return new TextDecoder().decode(result);
  } catch {
    throw aiError('AI_KEY_REPLACE');
  }
}

async function currentSettings(db, userId) {
  const { results } = await db.prepare('SELECT provider, model, gateway, encrypted_key, revision, updated_at FROM vibration_ai_settings WHERE user_id = ?')
    .bind(userId).all();
  return results[0] ?? null;
}

function publicSettings(saved, providers) {
  if (!saved) return null;
  const service = providers[saved.provider];
  return { provider: saved.provider, providerName: service?.name ?? saved.provider, model: saved.model, revision: saved.revision,
    updatedAt: saved.updated_at, needsKey: service?.base !== saved.gateway };
}

async function reserveRequest(db, userId, id) {
  if (!uuid(id)) throw aiError('AI_INPUT_INVALID', 400);
  const now = Date.now();
  await db.prepare('DELETE FROM vibration_ai_requests WHERE user_id = ? AND created_at < ?').bind(userId, now - 86_400_000).run();
  const { meta } = await db.prepare(`
    INSERT INTO vibration_ai_requests (user_id, id, created_at)
    SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM vibration_ai_requests WHERE user_id = ? AND created_at >= ?) < 8
    ON CONFLICT (user_id, id) DO NOTHING
  `).bind(userId, id, now, userId, now - 60_000).run();
  if (meta.changes !== 1) throw aiError('AI_REQUEST_LIMIT', 429);
}

async function saveSettings(db, userId, body, saved, service, key, apiKey) {
  if (!validModelId(body.model)) throw aiError('AI_MODEL_REQUIRED');
  await reserveRequest(db, userId, body.requestId);
  await generateText(service, apiKey, body.model, 'Reply with the single word OK.', 'Connection test. Reply OK.', 512);
  const revision = crypto.randomUUID();
  const updatedAt = new Date().toISOString();
  const secret = await encrypt(key, apiKey, userId, body.provider, service.base);
  const values = [body.provider, body.model, service.base, secret, revision, updatedAt];
  const operation = saved
    ? db.prepare(`UPDATE vibration_ai_settings SET provider = ?, model = ?, gateway = ?, encrypted_key = ?, revision = ?, updated_at = ?
        WHERE user_id = ? AND revision = ?`).bind(...values, userId, saved.revision)
    : db.prepare(`INSERT INTO vibration_ai_settings (provider, model, gateway, encrypted_key, revision, updated_at, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id) DO NOTHING`).bind(...values, userId);
  if ((await operation.run()).meta.changes !== 1) throw aiError('AI_SETTINGS_CHANGED', 409);
  return { provider: body.provider, providerName: service.name, model: body.model, revision, updatedAt, needsKey: false };
}

const evidenceInput = ({ lang, bundle }) => JSON.stringify({ language: lang === 'en' ? 'English' : 'Mongolian Cyrillic', channels: bundle });
const evidenceHash = async input => hex(await crypto.subtle.digest('SHA-256', encode(input)));

async function interpret(db, userId, body, saved, providers, key, signal, secret) {
  const service = saved && providers[saved.provider];
  if (!service || service.base !== saved.gateway) throw aiError('AI_SETUP_REQUIRED', 409);
  if (!validScopeHash(body.scopeHash)) throw aiError('AI_INPUT_INVALID', 400);
  const prepared = prepareEvidence(body);
  const input = evidenceInput(prepared);
  const apiKey = await decrypt(key, saved, userId);
  if (signal.aborted) throw aiError('AI_INPUT_INVALID', 400);
  await reserveRequest(db, userId, body.requestId);
  if (signal.aborted) throw aiError('AI_INPUT_INVALID', 400);
  const text = await generateText(service, apiKey, saved.model, analysisPrompt, input, 2800);
  const output = checkInterpretation(text, prepared.references);
  if ((await currentSettings(db, userId))?.revision !== saved.revision) throw aiError('AI_SETTINGS_CHANGED', 409);
  const data = { ...output, provider: saved.provider, providerName: service.name, model: saved.model, lang: prepared.lang,
    createdAt: new Date().toISOString(), runId: body.requestId, evidenceCount: prepared.count,
    scopeHash: body.scopeHash, evidenceHash: await evidenceHash(input) };
  return { ...data, receipt: await signAiReceipt(secret, userId, data) };
}

async function verify(secret, userId, body) {
  const data = await verifiedAiReceipt(secret, userId, body.receipt);
  if (data.scopeHash !== body.scopeHash) throw aiError('AI_RECEIPT_INVALID');
  const prepared = prepareEvidence({ lang: data.lang, channels: body.channels });
  if (data.evidenceHash !== await evidenceHash(evidenceInput(prepared))) throw aiError('AI_RECEIPT_INVALID');
  return data;
}

export async function handleAi(request, path, env, userId, json) {
  const actions = ['/api/ai/settings/status', '/api/ai/settings/models', '/api/ai/settings/save', '/api/ai/settings/remove', '/api/ai/interpret', '/api/ai/verify'];
  if (!actions.includes(path)) return json({ code: 'NOT_FOUND' }, 404);
  if (request.method !== 'POST') return json({ code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return json({ code: 'AI_INPUT_INVALID' }, 415);
  try {
    const body = await limitedJson(request, 192 * 1024).catch(error => {
      throw error.code === 'AI_PAYLOAD_LIMIT' ? error : aiError('AI_INPUT_INVALID', 400);
    });
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw aiError('AI_INPUT_INVALID', 400);
    if (path === actions[5]) return json(await verify(env.IBEX_AI_KEY_ENCRYPTION, userId, body));
    const db = env.PROFILE_DB, providers = aiProviders(env);
    const saved = await currentSettings(db, userId);
    if (path === actions[0]) {
      const available = await encryptionKey(env).then(() => true, () => false);
      return json({ available, config: publicSettings(saved, providers),
        providers: Object.entries(providers).map(([id, { name, base }]) => ({ id, name, endpoint: base })) });
    }
    if (body.revision !== (saved?.revision ?? null)) throw aiError('AI_SETTINGS_CHANGED', 409);
    if (path === actions[3]) {
      if (saved) {
        const { meta } = await db.prepare('DELETE FROM vibration_ai_settings WHERE user_id = ? AND revision = ?').bind(userId, saved.revision).run();
        if (meta.changes !== 1) throw aiError('AI_SETTINGS_CHANGED', 409);
      }
      return json({ config: null });
    }
    const key = await encryptionKey(env);
    if (path === actions[4]) return json(await interpret(db, userId, body, saved, providers, key, request.signal, env.IBEX_AI_KEY_ENCRYPTION));
    const service = typeof body.provider === 'string' && Object.hasOwn(providers, body.provider) ? providers[body.provider] : null;
    if (!service) throw aiError('AI_PROVIDER_REQUIRED');
    const enteredKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (enteredKey && !readyKey(enteredKey)) throw aiError('AI_KEY_REQUIRED');
    const apiKey = enteredKey || (saved?.provider === body.provider && saved.gateway === service.base
      ? await decrypt(key, saved, userId) : null);
    if (!apiKey) throw aiError('AI_KEY_REQUIRED');
    if (path === actions[1]) {
      await reserveRequest(db, userId, body.requestId);
      return json(await listModels(service, apiKey));
    }
    const input = body.provider === 'gemini' && typeof body.model === 'string'
      ? { ...body, model: body.model.replace(/^models\//, '') } : body;
    return json({ config: await saveSettings(db, userId, input, saved, service, key, apiKey) });
  } catch (error) {
    if (typeof error.code === 'string' && error.code.startsWith('AI_')) return json({ code: error.code }, error.status);
    return json({ code: 'AI_UNAVAILABLE' }, 503);
  }
}
