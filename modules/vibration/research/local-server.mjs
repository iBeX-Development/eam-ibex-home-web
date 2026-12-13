import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(root, 'dist');
const data = resolve(process.env.VIBRATION_RESEARCH_DATA || join(root, '.runtime/research-data'));
const runs = resolve(process.env.VIBRATION_RESEARCH_RUNS || join(root, '.runtime/research-runs'));
const python = process.env.VIBRATION_RESEARCH_PYTHON || 'python';
const port = Number(process.env.VIBRATION_RESEARCH_PORT || 4381);
const origin = 'http://127.0.0.1:' + port;
const api = '/api/v1/research/attempts';
const sessionId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const shaPattern = /^[0-9a-f]{64}$/;
const models = /^(?:M0[1-9]|M1[0-2])$/;
const bases = ['M01', 'M02', 'M03'];
const children = new Map();
const limit = 3;
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const sha = body => createHash('sha256').update(body).digest('hex');
const input = json(join(data, 'input.json'));
const release = json(join(dist, 'research/ottawa-v1/release.json'));
const equalHashes = (left, right) => ['train', 'calibration', 'validation'].every(key => left?.[key] === right?.[key]);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid VIBRATION_RESEARCH_PORT.');
if (release.splitSha256 !== input.splitSha256 || release.protocol.sha256 !== input.protocol.sha256 ||
    !equalHashes(release.dataPackHashes, input.dataPackHashes)) {
  throw new Error('Prepared Ottawa dataset does not match the built research release.');
}
mkdirSync(runs, { recursive: true });

const runFolder = id => join(runs, id);
function status(id) {
  const path = join(runFolder(id), 'status.json');
  return existsSync(path) ? json(path) : null;
}
function save(job) {
  const path = join(runFolder(job.id), 'status.json');
  writeFileSync(path + '.tmp', JSON.stringify(job));
  renameSync(path + '.tmp', path);
}
for (const id of readdirSync(runs).filter(id => sessionId.test(id))) {
  const job = status(id);
  if (job?.state === 'RUNNING' || job?.state === 'QUEUED') save({ ...job, state: 'FAILED', error: 'Interrupted training server.' });
}

function reply(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function requestBody(req) {
  if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw Object.assign(new Error('Open the research interface on its local training origin.'), { statusCode: 403 });
  }
  let raw = '';
  for await (const bytes of req) {
    raw += bytes.toString('utf8');
    if (raw.length > 32_768) throw Object.assign(new Error('Request is too large.'), { statusCode: 413 });
  }
  return JSON.parse(raw);
}

function normalize(body) {
  const { id, experimentId, jobId, modelId, lock, lockSha256, attempt, baseIds = {} } = body;
  if (![id, experimentId, jobId].every(value => typeof value === 'string' && sessionId.test(value)) ||
      typeof modelId !== 'string' || !models.test(modelId) || !Number.isInteger(attempt) || attempt < 1 || attempt > 5 ||
      !lock || ![11, 23, 47].includes(lock.seed) || lock.mode !== 'fit' || lock.dataset !== 'Ottawa' ||
      lock.archiveSha256 !== input.archiveSha256 || lock.splitSha256 !== input.splitSha256 ||
      lock.protocolSha256 !== input.protocol.sha256 || lock.dspSha256 !== input.dsp.sha256 ||
      !Array.isArray(lock.models) || !lock.models.includes(modelId) || new Set(lock.models).size !== lock.models.length ||
      lock.models.some(value => typeof value !== 'string' || !models.test(value)) ||
      !equalHashes(lock.dataPackHashes, input.dataPackHashes) || !shaPattern.test(lockSha256) || sha(JSON.stringify(lock)) !== lockSha256) {
    throw new Error('Attempt does not match the locked Ottawa release.');
  }
  if (modelId === 'M12' && !bases.every(model => typeof baseIds[model] === 'string' && sessionId.test(baseIds[model]))) {
    throw new Error('M12 needs three successful base attempts.');
  }
  return { id, experimentId, jobId, modelId, seed: lock.seed, lockSha256, attempt,
    baseIds: modelId === 'M12' ? Object.fromEntries(bases.map(model => [model, baseIds[model]])) : {} };
}

function loadBases(job) {
  for (const [key, id] of Object.entries(job.baseIds)) {
    const base = status(id);
    if (base?.state !== 'SUCCEEDED' || base.modelId !== key || base.experimentId !== job.experimentId ||
        base.seed !== job.seed || base.lockSha256 !== job.lockSha256) {
      throw new Error('Ensemble attempts must share the same experiment and input.');
    }
    writeFileSync(join(runFolder(job.id), key + '.result.json'), JSON.stringify(base.result));
  }
}

function start(spec) {
  const existing = status(spec.id);
  const signature = sha(JSON.stringify(spec));
  if (existing) {
    if (existing.signature !== signature) throw Object.assign(new Error('Attempt ID is already in use.'), { statusCode: 409 });
    return existing;
  }
  if (children.size >= limit) throw Object.assign(new Error('The training queue is at capacity.'), { statusCode: 429 });
  const folder = runFolder(spec.id);
  mkdirSync(folder, { recursive: true });
  loadBases(spec);
  const job = { ...spec, signature, state: 'RUNNING', startedAt: new Date().toISOString() };
  save(job);
  const child = spawn(python, [join(root, 'research/train.py'), data, folder, spec.modelId,
    '--seed', String(spec.seed), '--attempt', String(spec.attempt)], {
    cwd: root, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.set(spec.id, child);
  let logs = '';
  const append = buffer => { logs = (logs + buffer.toString()).slice(-8192); };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.once('error', append);
  const timer = setTimeout(() => child.kill(), 15 * 60_000);
  child.once('close', code => {
    clearTimeout(timer);
    children.delete(spec.id);
    const last = status(spec.id);
    if (last?.state !== 'RUNNING') return;
    try {
      if (code !== 0) throw new Error(logs.trim() || 'Python training did not finish.');
      const result = json(join(folder, spec.modelId + '.result.json'));
      if (result.modelId !== spec.modelId || result.seed !== spec.seed || result.attempt !== spec.attempt ||
          result.splitSha256 !== input.splitSha256 || !equalHashes(result.dataPackHashes, input.dataPackHashes) ||
          result.artifact.includes('/') || result.artifact.includes('\\') ||
          sha(readFileSync(join(folder, result.artifact))) !== result.artifactSha256) {
        throw new Error('Training result does not match the locked attempt.');
      }
      save({ ...last, state: 'SUCCEEDED', result, endedAt: new Date().toISOString() });
    } catch (issue) {
      save({ ...last, state: 'FAILED', error: issue.message, endedAt: new Date().toISOString() });
    }
  });
  return job;
}

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.csv': 'text/csv', '.ttf': 'font/ttf',
};

const server = createServer(async (req, res) => {
  if (req.headers.host !== new URL(origin).host) { reply(res, 403, { error: 'Use the local training origin.' }); return; }
  try {
    const path = new URL(req.url, origin).pathname;
    if (path === api && req.method === 'POST') {
      reply(res, 202, start(normalize(await requestBody(req))));
      return;
    }
    if (path.startsWith(api + '/')) {
      const id = path.slice(api.length + 1);
      const job = sessionId.test(id) ? status(id) : null;
      if (!job) { reply(res, 404, { error: 'Training attempt not found.' }); return; }
      if (req.method === 'GET') { reply(res, 200, job); return; }
      if (req.method === 'DELETE' && req.headers.origin === origin) {
        if (job.state === 'RUNNING') {
          save({ ...job, state: 'CANCELED', endedAt: new Date().toISOString() });
          children.get(id)?.kill();
        }
        reply(res, 200, status(id));
        return;
      }
      reply(res, 405, { error: 'Unsupported action.' });
      return;
    }
    const file = resolve(dist, '.' + (path === '/' ? '/index.html' : decodeURIComponent(path)));
    if (req.method !== 'GET' || !file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
      reply(res, 404, { error: 'Resource not found.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime[extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    });
    if (file === join(dist, 'index.html')) {
      res.end(readFileSync(file, 'utf8').replace('</head>', '<meta name="vibration-research-runtime" content="local-training"></head>'));
    } else {
      createReadStream(file).pipe(res);
    }
  } catch (issue) {
    if (!res.headersSent) reply(res, issue.statusCode ?? 422, { error: issue.message });
    else res.end();
  }
});

server.listen(port, '127.0.0.1', () => console.log('Vibration research training: ' + origin + '/#/research'));
for (const name of ['SIGINT', 'SIGTERM']) {
  process.once(name, () => {
    for (const child of children.values()) child.kill();
    server.close(() => process.exitCode = 0);
  });
}
