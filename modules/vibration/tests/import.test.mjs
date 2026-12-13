import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { gzipSync, zipSync } from 'fflate';
import { extractArchive } from '../src/preview/archive-import.js';
import { parseMeasurement, analyzeSignals, matlabAmplitude, MAX_FILE_BYTES, MAX_SAMPLES } from '../src/preview/dsp.js';
import { convertedWorkbook } from '../src/preview/export.js';
import { fileDigest } from '../src/preview/import-batch.js';
import { inspectTable } from '../src/preview/import-tables.js';
import { openZip } from '../src/preview/zip.js';
import { identifySource, selectSource } from '../src/research/source-selection.js';

const prepare = async (file, sheet = null) => {
  const inspected = await inspectTable(file);
  const result = inspected.items.find(item => item.sheet === sheet);
  assert(!result?.error, result?.error?.detail);
  assert.ok(result?.mapping);
  return result.mapping;
};
const reference = await readFile(new URL('../public/samples/fft-reference.csv', import.meta.url));
const referenceFile = new File([reference], 'reference.csv');
const referenceTable = await prepare(referenceFile);

test('MATLAB 5-second preset uses the full-record mean and the source Nyquist convention', () => {
  const signal = Float64Array.from({ length: 24 }, (_, i) => i >= 20 ? 6 : i % 2 === 0 ? 1 : -1);
  const result = matlabAmplitude(signal, 4);
  assert.equal(result.step, .2);
  assert.ok(Math.abs(result.values[0] - 1) < 1e-12);
  assert.ok(Math.abs(result.values.at(-1) - 2) < 1e-12);
});

test('two-header TSV infers physical acceleration and comma decimals with UTF-8 BOM', async () => {
  const lines = ['\uFEFFTime\tHorizontal', 'ms\tg', ...Array.from({ length: 20 }, (_, i) =>
    i + ',0\t' + (i/10).toFixed(1).replace('.', ','))];
  const file = new File([lines.join('\r\n')], 'acceleration.tsv');
  const mapping = await prepare(file);
  assert.equal(mapping.layout,'csv_two_headers');
  assert.equal(mapping.delimiter,'\t');
  assert.equal(mapping.decimalMark,',');
  assert.equal(mapping.timeUnit,'ms');
  assert.equal(mapping.channels[0].unit,'g');
  const result = await parseMeasurement(file, mapping, null);
  assert.equal(result.sampleRate,1000);
  assert.ok(Math.abs(result.channels[0].signal[10]-9.80665)<1e-10);
});

test('workbook sheets remain separate with exact vector data and source coordinate', async () => {
  const vector = { method:'fft', values:Float64Array.from([1,2,3]), x0:0, step:.2, xUnit:'Hz', yUnit:'m/s² peak', pointCount:3 };
  const items = ['Vertical', 'Horizontal'].map((name, i) => ({ record: {
    id:'test-'+i, filename:name+'.csv', sourceSha256:'hash', inputRevisionId:'version', sampleCount:16, channels:[{name}],
  }, vectors:[vector] }));
  const workbook = await convertedWorkbook(items);
  const source = new File([workbook], 'converted.xlsx');
  const layout = await inspectTable(source);
  assert.deepEqual(layout.items.map(item=>item.sheet),['Metadata','M1 Vertical','M2 Horizontal']);
  const first = await prepare(source, 'M1 Vertical');
  const parsed = await parseMeasurement(source, first, null);
  assert.equal(parsed.kind,'spectrum');
  assert.equal(parsed.scale,'peak');
  assert.deepEqual([...parsed.time],[0,.2,.4]);
  assert.deepEqual([...parsed.channels[0].signal],[1,2,3]);
  assert.deepEqual(parsed.methods,['spectrum']);
  const result = analyzeSignals([{ channelId:'test', time: parsed.time, values: parsed.channels[0].signal, unit: 'm/s²', scale: parsed.scale }], parsed.methods);
  assert.equal(result.series[0].yUnit,'m/s² peak');
  assert.deepEqual([...result.series[0].axis],[0,.2,.4]);
});

test('known archive file names remain independent from validated identity and malicious paths are rejected', async () => {
  const archive = zipSync({ 'point-A/reference.csv': reference, 'point-B/reference.csv': reference });
  const file = new File([archive], 'batch.zip');
  const members = await extractArchive(file);
  assert.equal(members.length,2);
  assert.notEqual(members[0].path,members[1].path);
  assert.equal(await fileDigest(members[0].file),await fileDigest(members[1].file));
  assert.throws(() => openZip(zipSync({'../invalid.csv':reference})), { code:'ZIP_INVALID' });
  const payload = gzipSync(reference);
  const [member] = await extractArchive(new File([payload],'measure.csv.gz'));
  assert.equal(member.path,'measure.csv');
  assert.equal(await fileDigest(member.file),await fileDigest(referenceFile));
});

test('companion RPM alignment is verified against the waveform axis', async () => {
  const wave = new File([reference.toString().replace(/,rpm\n/,'\n').replace(/,1800\.00000000/g,'')], 'wave.csv');
  const speed = new File([reference.toString().split('\n').filter(Boolean)
    .map((line,i) => i===0 ? 'time_s,rpm' : line.split(',').filter((_,n)=>n!==1).join(',')).join('\n')], 'speed.csv');
  const waveMapping = await prepare(wave);
  const speedMapping = await prepare(speed);
  assert.equal(speedMapping.kind,'rpm');
  const mapping = { ...waveMapping, speed: { ...speedMapping, column: speedMapping.channels[0].column } };
  const parsed = await parseMeasurement(wave,mapping,null,speed);
  assert.equal(parsed.rpmSource,'paired');
  assert.equal(parsed.rpm,1800);
  assert.equal(parsed.speedTrace.length,20_480);
  await assert.rejects(parseMeasurement(wave,{...mapping,speed:{...mapping.speed,offsetSeconds:.01}},null,speed), { code:'RPM_TIMEBASE_MISMATCH' });
});

test('unmatched and ambiguous data cannot silently start a benchmark', async () => {
  const release = JSON.parse(await readFile(new URL('../public/research/ottawa-v1/release.json', import.meta.url),'utf8'));
  const first = release.splits.validation[0].sourceSha256;
  assert.equal(identifySource(first)?.dataset,'Ottawa');
  assert.equal(selectSource([first], release).reason,'COHORT_INCOMPLETE');
  assert.equal(selectSource([await fileDigest(referenceFile)],release).reason,'NO_MATCH');
  assert.equal(selectSource([first,await fileDigest(referenceFile)],release).reason,'MIXED_SOURCES');
  const complete = release.splits.validation.map(item => item.sourceSha256);
  assert.equal(selectSource(complete,release).eligible.length,12);
  assert.equal(selectSource([release.archiveSha256],release).eligible.length,12);
  for (const count of [2,3]) {
    const limited = { ...release, models: Object.fromEntries(Object.entries(release.models).slice(0,count)) };
    assert.equal(selectSource(complete,limited).eligible.length,count);
  }
});

test('MAT v4, UFF 58 and LVM preserve real samples without invented units', async () => {
  const mat = new Uint8Array(20+7+16*8);
  const dv = new DataView(mat.buffer);
  [0,16,1,0,7].forEach((v,i)=>dv.setInt32(i*4,v,true));
  mat.set(new TextEncoder().encode('Signal\0'),20);
  for(let i=0;i<16;i++) dv.setFloat64(27+i*8,i,true);
  const matFile = new File([mat],'measure.mat');
  const matMapping = await prepare(matFile,'Signal');
  assert.equal(matMapping.xMode,'implicit');
  assert.equal(matMapping.channels[0].unit,'');
  matMapping.declaredRateHz=128;
  matMapping.channels[0].unit='m/s²';
  assert.equal((await parseMeasurement(matFile,matMapping)).channels[0].signal[15],15);

  const fmt = (v,n)=>String(v).padStart(n);
  const attrs = (n,label,unit)=>fmt(n,10)+fmt(0,5).repeat(3)+' '+label.padEnd(20)+' '+unit.padEnd(20);
  const uff = new File([['    -1','    58','Reference','NONE','NONE','NONE','NONE',
    fmt(1,5)+fmt(1,10)+fmt(1,5)+fmt(0,10)+' Point'.padEnd(11)+fmt(1,10)+fmt(1,4),
    [fmt(4,10),fmt(16,10),fmt(1,10),fmt(0,13),fmt(.01,13),fmt(0,13)].join(''),
    attrs(17,'Time','s'),attrs(12,'Acceleration','m/s²'),attrs(0,'NONE','NONE'),attrs(0,'NONE','NONE'),
    ...Array.from({length:4},(_,b)=>Array.from({length:4},(_,i)=>fmt(i+b*4,20)).join('')),
    '    -1',''].join('\n')],'measure.uff');
  const uffMapping = await prepare(uff,'UFF 58 · 1');
  assert.equal(uffMapping.declaredRateHz,100);
  assert.equal(uffMapping.channels[0].unit,'m/s²');
  assert.equal((await parseMeasurement(uff,uffMapping)).channels[0].signal[15],15);

  const lvm = new File([['LabVIEW Measurement','Separator\tTab','X_Columns\tNo','Multi_Headings\tYes','***End_of_Header***','',
    'Channels\t1','Samples\t16','X_Dimension\tTime','X0\t0','Delta_X\t0.01','***End_of_Header***',
    'X_Value\tAcceleration (m/s²)\tComment',
    ...Array.from({length:16},(_,i)=>'\t'+i+'\t'),''].join('\n')],'measure.lvm');
  const lvmMapping = await prepare(lvm,'LVM · 1 · Acceleration (m/s²)');
  assert.equal((await parseMeasurement(lvm,lvmMapping)).sampleRate,100);
});

test('binary import requires a manifest and numeric calibration', async () => {
  const bytes = new ArrayBuffer(64), grid = new DataView(bytes);
  for(let i=0;i<16;i++)grid.setFloat32(i*4,i,true);
  const raw = { type:'f32', endian:'little', sampleRateHz:128, frames:16,
    channels:[{ name:'Acceleration', unit:'m/s²', gain:2, offset:-1 }] };
  const file = new File([bytes],'measure.bin');
  const { items } = await inspectTable(file,{raw});
  const mapping = items[0].mapping;
  await assert.rejects(parseMeasurement(file,mapping),{code:'CALIBRATION_REQUIRED'});
  const result = await parseMeasurement(file,{...mapping,calibrationRef:'Fixture 1'});
  assert.equal(result.channels[0].signal[15],29);
});

test('two million samples accepted, extra sample and over-sized source flagged', async () => {
  const lines = ['accel_m_s2\n'];
  for (let i=0;i<MAX_SAMPLES/10000;i++) lines.push('0\n'.repeat(10000));
  const mapping = { ...referenceTable, xMode:'implicit', timeColumn:null, speedColumn:null, declaredRateHz:4096,
    channels:[{ column:0,name:'Acceleration',unit:'m/s²', axis:'X' }] };
  const accepted = await parseMeasurement(new File(lines, 'limit.csv'),mapping);
  assert.equal(accepted.sampleCount,MAX_SAMPLES);
  await assert.rejects(parseMeasurement(new File([...lines,'0\n'],'over.csv'),mapping),{code:'ROW_LIMIT'});
  const block = new Uint8Array(1<<20);
  const huge = new Blob([...Array(128).fill(new Blob([block])), 'X']);
  assert.equal(huge.size,MAX_FILE_BYTES+1);
  await assert.rejects(parseMeasurement(huge,mapping),{code:'FILE_TOO_LARGE'});
});
