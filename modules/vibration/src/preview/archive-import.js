import { MAX_BATCH_ITEMS, MAX_EXPANDED_BYTES, MAX_FILE_BYTES, TrialIssue } from './import-limits.js';
import { openZip, safePath } from './zip.js';

const issue = detail => new TrialIssue('ARCHIVE_INVALID', detail);
const decoder = new TextDecoder('utf-8', { fatal: true });
const member = (path, bytes) => ({ path, file: new File([bytes], path.split('/').at(-1)) });

async function gzip(file) {
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return new Blob(parts);
      size += value.byteLength;
      if (size > MAX_EXPANDED_BYTES) throw issue('Задалсан GZIP 256 MiB хязгаараас хэтэрсэн.');
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function tar(bytes) {
  const files = [], paths = new Set();
  const octal = value => /^[0-7]+$/.test(value) ? Number.parseInt(value, 8) : NaN;
  for (let cursor = 0; cursor + 512 <= bytes.length;) {
    const block = bytes.subarray(cursor, cursor + 512);
    if (block.every(byte => !byte)) {
      if (!bytes.subarray(cursor).every(byte => !byte)) throw issue('TAR архивын төгсгөл хүчингүй.');
      return files;
    }
    const label = (first, end) => decoder.decode(block.subarray(first, end)).split('\0', 1)[0];
    const length = octal(label(124, 136).trim());
    const checksum = octal(label(148, 156).trim());
    const expected = block.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0);
    const type = label(156, 157);
    const prefix = label(345, 500);
    const fullPath = (prefix ? prefix + '/' : '') + label(0, 100);
    const path = type === '5' ? fullPath.replace(/\/$/, '') : fullPath;
    const from = cursor + 512;
    if (length > MAX_FILE_BYTES || !Number.isSafeInteger(length) || checksum !== expected || !safePath(path)
      || paths.has(path) || from + length > bytes.length || !['0','', '5'].includes(type) || type === '5' && length !== 0) {
      throw issue('TAR-д баталгаатай ердийн файл эсвэл хавтас шаардана.');
    }
    paths.add(path);
    if (type !== '5') files.push(member(path, bytes.subarray(from, from + length)));
    if (paths.size > MAX_BATCH_ITEMS) throw issue('TAR-д 256 хүртэл гишүүн орно.');
    cursor = from + 512 * Math.ceil(length / 512);
  }
  throw issue('TAR архивын төгсгөл дутуу байна.');
}

export async function extractArchive(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.zip')) {
    const zip = openZip(new Uint8Array(await file.arrayBuffer()));
    return [...zip.read(zip.entries.map(entry => entry.name))].map(([path, bytes]) => member(path, bytes));
  }
  const payload = name.endsWith('.gz') || name.endsWith('.tgz') ? await gzip(file) : file;
  if (name.endsWith('.tar') || name.endsWith('.tar.gz') || name.endsWith('.tgz')) return tar(new Uint8Array(await payload.arrayBuffer()));
  const path = file.name.slice(0, -3);
  if (!safePath(path) || payload.size > MAX_FILE_BYTES) throw issue('Задалсан GZIP файлын нэр эсвэл хэмжээ хүчингүй.');
  return [{ path, file: new File([payload], path) }];
}
