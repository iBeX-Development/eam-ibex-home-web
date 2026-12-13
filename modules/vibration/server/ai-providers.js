export const aiError = (code, status = 422) => Object.assign(new Error(code), { code, status });
export const validModelId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,159}$/.test(value)
  && value.split('/').every(part => part && part !== '.' && part !== '..');

const bearer = key => ({ Authorization: 'Bearer ' + key });
const openAiChat = {
  headers: bearer,
  request: (model, system, input, limit) => ['/chat/completions', {
    model, messages: [{ role: 'system', content: system }, { role: 'user', content: input }], max_tokens: limit,
  }],
  text: output => output?.choices?.[0]?.message?.content,
};
const services = {
  openai: {
    name: 'OpenAI', base: 'https://api.openai.com/v1', headers: bearer,
    request: (model, system, input, limit) => ['/responses', {
      model, instructions: system, input, max_output_tokens: limit, store: false,
    }],
    text: output => output?.output?.filter(item => item.type === 'message')
      .flatMap(item => item.content.filter(part => part.type === 'output_text').map(part => part.text)).join('\n'),
  },
  anthropic: {
    name: 'Anthropic Claude', base: 'https://api.anthropic.com/v1',
    headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
    request: (model, system, input, limit) => ['/messages', {
      model, system, messages: [{ role: 'user', content: input }], max_tokens: limit,
    }],
    text: output => output?.content?.filter(part => part.type === 'text').map(part => part.text).join('\n'),
  },
  gemini: {
    name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta',
    headers: key => ({ 'x-goog-api-key': key }),
    models: output => output?.models?.filter(item => item.supportedGenerationMethods?.includes('generateContent'))
      .map(item => item.name?.replace(/^models\//, '')),
    request: (model, system, input, limit) => ['/models/' + encodeURIComponent(model) + ':generateContent', {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: { maxOutputTokens: limit },
    }],
    text: output => output?.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text).join('\n'),
  },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com', ...openAiChat },
};

function configuredGateway(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    // Only deployment configuration supplies this address. User requests never supply a URL.
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      return url.href.replace(/\/+$/, '');
    }
  } catch { /* Leave an invalid gateway disabled. */ }
  return null;
}

export function aiProviders(env) {
  const gateway = configuredGateway(env.IBEX_AI_COMPATIBLE_BASE);
  return gateway
    ? { ...services, compatible: { name: 'OpenAI-compatible API', base: gateway, ...openAiChat } }
    : services;
}

export async function limitedJson(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) throw aiError('AI_PAYLOAD_LIMIT', 413);
  const reader = response.body?.getReader();
  if (!reader) throw aiError('AI_INPUT_INVALID', 400);
  const decoder = new TextDecoder();
  let length = 0, data = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw aiError('AI_PAYLOAD_LIMIT', 413);
      }
      data += decoder.decode(value, { stream: true });
    }
    return JSON.parse(data + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

async function requestProvider(provider, key, path, body) {
  const signal = AbortSignal.timeout(45_000);
  try {
    const response = await fetch(provider.base + path, {
      method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/json', ...provider.headers(key), ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined, signal, redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw aiError('AI_PROVIDER_AUTH');
      if ([402, 429].includes(response.status)) throw aiError('AI_PROVIDER_LIMIT', 429);
      if ([400, 404, 405, 422].includes(response.status)) throw aiError(body ? 'AI_PROVIDER_MODEL' : 'AI_MODELS_UNAVAILABLE');
      throw aiError('AI_PROVIDER_UNAVAILABLE', 502);
    }
    return await limitedJson(response, 512 * 1024);
  } catch (error) {
    if (signal.aborted) throw aiError('AI_PROVIDER_TIMEOUT', 504);
    if (error.code?.startsWith?.('AI_PROVIDER_') || error.code === 'AI_MODELS_UNAVAILABLE') throw error;
    throw aiError('AI_PROVIDER_UNAVAILABLE', 502);
  }
}

export async function listModels(provider, key) {
  const output = await requestProvider(provider, key, '/models');
  const ids = provider.models ? provider.models(output) : output?.data?.map?.(item => item.id);
  if (!Array.isArray(ids)) throw aiError('AI_MODELS_UNAVAILABLE');
  return { models: [...new Set(ids.filter(validModelId))].sort().slice(0, 300),
    partial: Boolean(output.has_more || output.nextPageToken || ids.length > 300) };
}

export async function generateText(provider, key, model, system, input, limit) {
  const [path, body] = provider.request(model, system, input, limit);
  const text = provider.text(await requestProvider(provider, key, path, body));
  if (typeof text !== 'string' || !text.trim()) throw aiError('AI_MODEL_EMPTY');
  return text.trim();
}
