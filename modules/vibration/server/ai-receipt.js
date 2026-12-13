import { aiError } from './ai-providers.js';

const encode = value => new TextEncoder().encode(value);
const decode64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
const encode64 = value => btoa(String.fromCharCode(...value));
export const validScopeHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

async function receiptKey(secret) {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(secret)) throw aiError('AI_STORAGE_UNAVAILABLE', 503);
  const base = await crypto.subtle.importKey('raw', decode64(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encode('iBeX Vibration AI receipt v1'),
  }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}

const message = (userId, payload) => encode(JSON.stringify(['v1', userId, payload]));

export async function signAiReceipt(secret, userId, data) {
  const payload = encode64(encode(JSON.stringify(data)));
  const signature = await crypto.subtle.sign('HMAC', await receiptKey(secret), message(userId, payload));
  return ['v1', payload, encode64(new Uint8Array(signature))].join('.');
}

export async function verifiedAiReceipt(secret, userId, receipt) {
  const invalid = () => aiError('AI_RECEIPT_INVALID');
  if (typeof receipt !== 'string' || receipt.length > 24_000) throw invalid();
  const [version, payload, signature, extra] = receipt.split('.');
  if (version !== 'v1' || !payload || !signature || extra !== undefined) throw invalid();
  const key = await receiptKey(secret);
  try {
    const valid = await crypto.subtle.verify('HMAC', key, decode64(signature), message(userId, payload));
    if (!valid) throw invalid();
    return JSON.parse(new TextDecoder().decode(decode64(payload)));
  } catch { throw invalid(); }
}
