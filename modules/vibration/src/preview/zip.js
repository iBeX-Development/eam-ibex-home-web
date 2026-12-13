import { unzipSync } from 'fflate';
import { MAX_BATCH_ITEMS, MAX_EXPANDED_BYTES, MAX_FILE_BYTES, TrialIssue } from './import-limits.js';

export function safePath(path) {
  return typeof path === 'string' && path.length <= 1024 && !/[\\:\0-\x1f]/.test(path)
    && path.split('/').every(part => part && part !== '.' && part !== '..' && part !== '__proto__');
}

const invalid = (path) => new TrialIssue('ZIP_INVALID', 'ZIP-ийн бүтэц, зам эсвэл хяналтын нийлбэр зөрж байна.', { path });

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const value of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ value) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

export function openZip(bytes, maxEntries = MAX_BATCH_ITEMS, maximumMember = MAX_FILE_BYTES) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = offset => data.getUint16(offset, true);
  const u32 = offset => data.getUint32(offset, true);
  let end = bytes.length - 22;
  const start = Math.max(0, end - 65_535);
  while (end >= start && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < start || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) throw invalid();
  const count = u16(end + 10), first = u32(end + 16), size = u32(end + 12);
  if (count > maxEntries || first + size !== end) throw invalid();
  let offset = first, expanded = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw invalid();
    const flags = u16(offset + 8), method = u16(offset + 10);
    const compressed = u32(offset + 20), length = u32(offset + 24), crc = u32(offset + 16);
    const nameLength = u16(offset + 28), extra = u16(offset + 30), comment = u16(offset + 32);
    const local = u32(offset + 42), next = offset + 46 + nameLength + extra + comment;
    if (next > end || local + 30 > first || u32(local) !== 0x04034b50
      || (flags & 1) || ![0, 8].includes(method) || u16(local + 8) !== method
      || (method === 0 && compressed !== length)) throw invalid();
    let name;
    try { name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)); }
    catch { throw invalid(); }
    const localNameLength = u16(local + 26);
    const dataStart = local + 30 + localNameLength + u16(local + 28);
    const directory = name.endsWith('/');
    if (!safePath(directory ? name.slice(0, -1) : name) || entries.has(name)
      || (directory && length) || dataStart + compressed > first
      || nameLength !== localNameLength
      || bytes.subarray(offset + 46, offset + 46 + nameLength)
        .some((byte, index) => byte !== bytes[local + 30 + index])) throw invalid(name);
    expanded += length;
    if (length > maximumMember || expanded > MAX_EXPANDED_BYTES) {
      throw new TrialIssue('ZIP_EXPANDED_LIMIT', 'Задалсан архив форматад заасан хэмжээний хязгаарт багтаагүй.', { path: name });
    }
    entries.set(name, { name, length, crc, directory });
    offset = next;
  }
  if (offset !== end) throw invalid();
  return {
    entries: [...entries.values()].filter(item => !item.directory),
    read(paths) {
      const wanted = new Set(paths);
      let files;
      try { files = unzipSync(bytes, { filter: ({ name }) => wanted.has(name) }); }
      catch { throw invalid(); }
      const extracted = new Map();
      for (const name of wanted) {
        const item = entries.get(name), value = Object.hasOwn(files, name) ? files[name] : null;
        if (!item || !value || item.length !== value.length || item.crc !== crc32(value)) throw invalid(name);
        extracted.set(name, value);
      }
      return extracted;
    },
  };
}
