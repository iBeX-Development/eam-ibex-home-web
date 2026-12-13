import { MAX_COLUMNS, MAX_SAMPLES, TrialIssue } from './import-limits.js';
import { openZip } from './zip.js';

const issue = detail => new TrialIssue('NUMPY_INVALID', detail);
const numeric = {
  f4: [4, 'getFloat32'], f8: [8, 'getFloat64'],
  i1: [1, 'getInt8'], i2: [2, 'getInt16'], i4: [4, 'getInt32'],
  u1: [1, 'getUint8'], u2: [2, 'getUint16'], u4: [4, 'getUint32'],
};

function readArray(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || bytes[0] !== 0x93 || new TextDecoder().decode(bytes.subarray(1,6)) !== 'NUMPY') {
    throw issue('NPY толгой танигдсангүй.');
  }
  const version = bytes[6];
  if (![1,2,3].includes(version)) throw issue('NPY хувилбар дэмжигдээгүй.');
  const start = version === 1 ? 10 : 12;
  const offset = start + (version === 1 ? data.getUint16(8, true) : data.getUint32(8, true));
  if (offset > bytes.length || offset - start > 65536) throw issue('NPY толгойн урт зөрж байна.');
  const header = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, offset));
  const dtype = /['"]descr['"]:\s*['"]([<>=|])([fiu][1248])['"]/.exec(header);
  const order = /['"]fortran_order['"]:\s*(True|False)/.exec(header)?.[1];
  const shape = /['"]shape['"]:\s*\(\s*(\d+)\s*,\s*(\d*)\s*,?\s*\)/.exec(header);
  if (!dtype || !order || !shape || !Object.hasOwn(numeric, dtype[2]) || dtype[1] === '=') {
    throw issue('NPY-д бодит тоон 1D/2D массив, илэрхий байтын дараалал шаардана.');
  }
  const [unit, getter] = numeric[dtype[2]];
  const n = Number(shape[1]), m = Number(shape[2] || 1), little = dtype[1] !== '>';
  if (n < 1 || n > MAX_SAMPLES || m < 1 || m > MAX_COLUMNS
    || (dtype[1] === '|' && unit !== 1) || offset + n*m*unit !== bytes.length) throw issue('NPY-ийн dtype, shape ба байтын хэмжээ зөрж байна.');
  return function* () {
    yield { row: 1, fields: Array.from({ length: m }, (_, i) => 'CH ' + (i+1)) };
    for (let r = 0; r < n; r++) {
      yield { row: r+2, fields: Array.from({ length: m }, (_, c) =>
        data[getter](offset + (order === 'True' ? c*n+r : r*m+c)*unit, little)) };
    }
  };
}

export async function openNumpy(file, format) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const zip = format === 'npz' ? openZip(bytes) : null;
  const names = zip ? zip.entries.filter(item => item.name.endsWith('.npy')).map(item => item.name) : ['NPY'];
  if (!names.length) throw issue('NPZ-д NPY массив олдсонгүй.');
  return { sheets: names.map(name => ({ name })), metadata: {},
    rows(name) {
      if (!names.includes(name)) throw issue('NumPy массив олдсонгүй.');
      return readArray(zip ? zip.read([name]).get(name) : bytes)();
    },
  };
}
