import { MAX_BATCH_ITEMS, MAX_COLUMNS, MAX_EXPANDED_BYTES, MAX_SAMPLES, TrialIssue } from './import-limits.js';

const matIssue = detail => new TrialIssue('MAT_INVALID', detail);
const numericTypes = {
  1: [1, 'getInt8'], 2: [1, 'getUint8'], 3: [2, 'getInt16'], 4: [2, 'getUint16'],
  5: [4, 'getInt32'], 6: [4, 'getUint32'], 7: [4, 'getFloat32'], 9: [8, 'getFloat64'],
};
const v4Types = { 0: 9, 1: 7, 2: 5, 3: 3, 4: 4, 5: 2 };
const chars = new TextDecoder('utf-8', { fatal: true });

function view(bytes) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }

function realArray(bytes, type, rows, cols, le) {
  if (!Object.hasOwn(numericTypes, type)) return null;
  const [unit, method] = numericTypes[type];
  if (bytes.byteLength !== unit * rows * cols) throw matIssue('MAT массивын хэмжээ зөрж байна.');
  const grid = view(bytes);
  if (rows === 1) [rows, cols] = [cols, 1];
  if (rows > MAX_SAMPLES || cols > MAX_COLUMNS) throw matIssue('MAT матрицын мөр эсвэл багана импортын хязгаараас хэтэрсэн.');
  return { rows, cols, at: (row, col) => grid[method]((col * rows + row) * unit, le) };
}

async function boundedDeflate(bytes, maximum) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maximum) throw matIssue('Задалсан MAT 256 MiB хязгаараас хэтэрсэн.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

function* elements(bytes, le) {
  const buffer = view(bytes);
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw matIssue('MAT элементийн толгой дутуу байна.');
    const smallType = buffer.getUint16(offset, le), smallLength = buffer.getUint16(offset + 2, le);
    if (smallType > 0 && smallLength > 0 && smallLength <= 4) {
      yield { type: smallType, data: bytes.subarray(offset + 4, offset + 4 + smallLength) };
      offset += 8;
      continue;
    }
    const type = buffer.getUint32(offset, le), length = buffer.getUint32(offset + 4, le);
    const start = offset + 8, end = start + length;
    if (end > bytes.length) throw matIssue('MAT элементийн байтын хэмжээ зөрж байна.');
    yield { type, data: bytes.subarray(start, end) };
    offset = type === 15 ? end : start + Math.ceil(length / 8) * 8;
  }
}

function v5Matrix(bytes, le) {
  const parts = elements(bytes, le);
  const flags = parts.next().value?.data, dims = parts.next().value?.data, name = parts.next().value?.data;
  if (!flags || flags.length < 8 || !dims || dims.length < 8 || dims.length % 4 || !name) throw matIssue('MAT массивын тайлбар дутуу байна.');
  const attributes = view(flags).getUint32(0, le), category = attributes & 255;
  if (category < 6 || category > 15 || attributes & 0xa00) return null;
  const shape = Array.from({ length: dims.length / 4 }, (_, i) => view(dims).getInt32(i * 4, le));
  if (shape.some(value => value < 1) || shape.slice(2).some(value => value !== 1)) return null;
  const raw = parts.next().value;
  if (!raw) throw matIssue('MAT тоон массивын утга байхгүй.');
  const grid = realArray(raw.data, raw.type, shape[0], shape[1], le);
  return grid ? { ...grid, name: chars.decode(name) } : null;
}

async function readV5(bytes, le) {
  const grids = [];
  let expanded = 0;
  for (const element of elements(bytes.subarray(128), le)) {
    let raw = element.data;
    if (element.type === 15) {
      const unpacked = await boundedDeflate(raw, MAX_EXPANDED_BYTES - expanded);
      expanded += unpacked.length;
      const packed = [...elements(unpacked, le)];
      if (packed.length !== 1 || packed[0].type !== 14) throw matIssue('MAT шахсан массивын бүтэц танигдсангүй.');
      raw = packed[0].data;
    } else if (element.type !== 14) continue;
    const grid = v5Matrix(raw, le);
    if (grid) grids.push(grid);
    if (grids.length > MAX_BATCH_ITEMS) throw matIssue('MAT файлд 256-аас олон тоон массив байна.');
  }
  return grids;
}

function readV4(bytes) {
  if (bytes.length < 20) throw matIssue('MAT толгой дутуу байна.');
  const buffer = view(bytes);
  const first = buffer.getInt32(0, true);
  const le = first >= 0 && first < 1000;
  const grids = [];
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 20 > bytes.length) throw matIssue('MAT v4 массивын толгой дутуу байна.');
    const mode = buffer.getInt32(offset, le);
    const rows = buffer.getInt32(offset + 4, le), cols = buffer.getInt32(offset + 8, le);
    const imaginary = buffer.getInt32(offset + 12, le), nameLength = buffer.getInt32(offset + 16, le);
    const type = v4Types[Math.floor(mode / 10) % 10], numeric = mode % 10 === 0;
    const unit = numericTypes[type]?.[0];
    if (mode < 0 || Math.floor(mode / 1000) !== (le ? 0 : 1) || !numeric || !unit || rows < 1 || cols < 1
      || nameLength < 1 || nameLength > 1024 || ![0, 1].includes(imaginary)) {
      throw matIssue('MAT v4-ийн бодит тоон матриц дэмжинэ.');
    }
    const start = offset + 20 + nameLength, length = rows * cols * unit;
    if (!Number.isSafeInteger(length) || start + length * (1 + imaginary) > bytes.length) throw matIssue('MAT v4 массивын урт зөрж байна.');
    const name = chars.decode(bytes.subarray(offset + 20, start - 1));
    if (!imaginary) grids.push({ ...realArray(bytes.subarray(start, start + length), type, rows, cols, le), name });
    offset = start + length * (1 + imaginary);
    if (grids.length > MAX_BATCH_ITEMS) throw matIssue('MAT файлд 256-аас олон массив байна.');
  }
  return grids;
}

export async function openMat(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const signature = new TextDecoder().decode(bytes.subarray(0, 32));
  if (signature.startsWith('MATLAB 7.3') || bytes[0] === 0x89 && signature.includes('HDF')) {
    throw new TrialIssue('MAT_HDF5_REQUIRED', 'MAT v7.3 файлд HDF5 хөрвүүлэгч хэрэглэнэ үү.');
  }
  let arrays;
  if (signature.startsWith('MATLAB')) {
    const endian = String.fromCharCode(bytes[126], bytes[127]);
    if (!['IM','MI'].includes(endian)) throw matIssue('MAT байтын дараалал танигдсангүй.');
    arrays = await readV5(bytes, endian === 'IM');
  } else arrays = readV4(bytes);
  const scalars = Object.fromEntries(arrays.filter(grid => grid.rows === 1 && grid.cols === 1).map(grid => [grid.name, grid.at(0,0)]));
  const sampleRateHz = Object.entries(scalars).find(([name]) => /^(?:fs|sample_?rate(?:_?hz)?|sampling_?rate(?:_?hz)?)$/i.test(name))?.[1];
  const rpm = Object.entries(scalars).find(([name]) => /(?:^|_)rpm$/i.test(name))?.[1];
  const sheets = arrays.filter(grid => grid.rows > 1).map(grid => ({ name: grid.name, grid }));
  if (!sheets.length || new Set(sheets.map(item => item.name)).size !== sheets.length) throw matIssue('Давхардалгүй, унших боломжтой бодит MAT массив олдсонгүй.');
  return {
    sheets, metadata: { sampleRateHz, rpm },
    rows(name) {
      const item = sheets.find(sheet => sheet.name === name);
      if (!item) throw matIssue('MAT хувьсагч олдсонгүй.');
      const { grid } = item;
      return (function* () {
        yield { row: 1, fields: Array.from({ length: grid.cols }, (_, i) => grid.cols === 1 ? name : name + ' [' + (i + 1) + ']') };
        for (let r = 0; r < grid.rows; r++) yield { row: r + 2, fields: Array.from({ length: grid.cols }, (_, c) => grid.at(r,c)) };
      })();
    },
  };
}
