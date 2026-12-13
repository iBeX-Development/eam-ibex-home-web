import { MAX_SAMPLES, TrialIssue } from './import-limits.js';

const unsupported = detail => new TrialIssue('BINARY_PROFILE_REQUIRED', detail);
const types = {
  f32: [4, 'getFloat32'], f64: [8, 'getFloat64'],
  i16: [2, 'getInt16'], i32: [4, 'getInt32'], u16: [2, 'getUint16'],
};
function table(grid, offset, type, frameBytes, columns, rate, frames, little, overrides = []) {
  if (![rate, frames].every(Number.isFinite) || rate <= 0 || !Number.isInteger(frames) || frames < 1 || frames > MAX_SAMPLES
    || columns < 1 || columns > 8 || grid.byteLength < offset + frames * frameBytes) throw unsupported('Бинар дээж, суваг эсвэл Fs профайл зөрж байна.');
  const names = Array.from({ length: columns }, (_, i) => overrides[i]?.name || 'CH ' + (i+1));
  const hint = { kind: 'waveform', timeColumn: null, declaredRateHz: rate,
    channels: names.map((name, column) => ({ column, name, ...overrides[column] })) };
  const read = type === 'i24' ? (o) => (grid.getUint8(o) | grid.getUint8(o+1) << 8 | grid.getUint8(o+2) << 16) << 8 >> 8
    : type === 'u8' ? (o) => grid.getUint8(o) - 128 : (o) => grid[types[type][1]](o,little);
  return { sheets: [{ name: 'Signal', hint }], metadata: { sampleRateHz: rate, requiresCalibration: true },
    rows(name) {
      if (name !== 'Signal') throw unsupported('Дохионы сегмент сонгоно уу.');
      return (function* () {
        yield { row: 1, fields: names };
        const width = frameBytes / columns;
        for (let row=0; row<frames; row++) yield {
          row: row+2, fields: names.map((_, col) => read(offset + row*frameBytes + col*width)),
        };
      })();
    },
  };
}

export async function openBinary(file, manifest) {
  const spec = manifest.raw;
  if (!spec || !Object.hasOwn(types, spec.type) || !['little','big'].includes(spec.endian)
    || !Array.isArray(spec.channels) || spec.channels.length < 1 || spec.channels.length > 8) {
    throw unsupported('BIN/RAW-д манифестын төрөл, байтын дараалал, Fs ба сувгууд шаардана.');
  }
  const frame = types[spec.type][0] * spec.channels.length;
  if (file.size !== frame * spec.frames) throw unsupported('Бинар байтын хэмжээ манифесттай таарахгүй.');
  return table(new DataView(await file.arrayBuffer()), 0, spec.type, frame, spec.channels.length,
    spec.sampleRateHz, spec.frames, spec.endian === 'little', spec.channels);
}

export async function openWave(file) {
  const data = new DataView(await file.arrayBuffer());
  const tag = offset => String.fromCharCode(...new Uint8Array(data.buffer, offset, 4));
  if (data.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || data.getUint32(4,true)+8 > data.byteLength) {
    throw unsupported('RIFF/WAVE толгой танигдсангүй.');
  }
  const end = data.getUint32(4,true)+8;
  let format, values;
  for (let cursor=12; cursor+8<=end;) {
    const id = tag(cursor), size = data.getUint32(cursor+4,true), base = cursor+8;
    if (base+size > end) throw unsupported('WAV өгөгдлийн урт зөрж байна.');
    if (id === 'fmt ' && size >= 16) {
      const encoding = data.getUint16(base,true), bits = data.getUint16(base+14,true);
      const columns = data.getUint16(base+2,true), rate = data.getUint32(base+4,true), frame = data.getUint16(base+12,true);
      const type = encoding === 1 ? ({8:'u8',16:'i16',24:'i24',32:'i32'})[bits] : encoding === 3 && bits === 32 ? 'f32' : null;
      if (!type || columns * bits / 8 !== frame || data.getUint32(base+8,true) !== rate*frame) throw unsupported('PCM эсвэл Float32 WAV формат шаардлагатай.');
      format = { type, columns, rate, frame };
    } else if (id === 'data' && !values) values = { base, size };
    cursor = base+size+(size%2);
  }
  if (!format || !values || values.size % format.frame) throw unsupported('WAV-ийн fmt эсвэл data бичлэг дутуу байна.');
  return table(data, values.base, format.type, format.frame, format.columns, format.rate, values.size / format.frame, true);
}
