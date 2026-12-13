import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { analyzeSignals, parseMeasurement } from '../src/preview/dsp.js';
import { makeExport } from '../src/preview/export.js';

const file = new Blob([await readFile(new URL('../public/samples/fft-reference.csv', import.meta.url))]);
const mapping = { delimiter: ',', layout: 'csv_simple', timeUnit: 's', timeColumn: 0, speedColumn: 2,
  declaredRateHz: 4096, channels: [{ column: 1, unit: 'm/s²', axis: 'Radial' }] };
const source = await parseMeasurement(file, mapping);
const channel = { id: source.channels[0].id, name: source.channels[0].name, unit: 'm/s²', axis: 'Radial',
  sessionName: 'Жишиг CSV', equipmentCode: 'P-01', sampleRate: 4096, sampleCount: 20480, rpm: 1800, version: 1,
  sourceSha256: '9472d30c494f32d70cb19f26e0da8926be6b5ac9d11f0b178ab29296fb7756dc', filename: 'fixed_speed_fft.csv', flags: [] };
const run = analyzeSignals([{
  channelId: channel.id, unit: channel.unit, values: source.channels[0].signal, time: source.time, rate: source.sampleRate,
  rpm: source.rpm, harmonics: true,
}], ['waveform', 'fft', 'psd']);
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-7, 'Expected ' + expected + ', found ' + value);

test('v1.3 reference spectrum and Welch bands match the local pilot', () => {
  assert.equal(source.quality, 'valid');
  assert.equal(source.sampleCount, 20480);
  assert.equal(source.sampleRate, 4096);
  assert.equal(source.rpm, 1800);
  assert.equal(run.series.find(item => item.method === 'fft').step, .2);
  const peaks = run.evidence.filter(e => e.kind === 'peak');
  assert.deepEqual(peaks.slice(0, 2).map(e => e.frequency), [30, 60]);
  near(peaks[0].value, 1.4);
  near(peaks[1].value, .45);
  near(run.evidence.find(e => e.kind === 'overall').value, 1.03983172);
  near(run.evidence.find(e => e.startHz === 25).value, .98994949);
  near(run.evidence.find(e => e.startHz === 55).value, .31819805);
});

test('a two-header semicolon CSV converts g and milliseconds', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => i + ';' + .01 * i).join('\n');
  const actual = await parseMeasurement(new Blob(['Time;Sensor\nms;g\n' + rows]), {
    ...mapping, delimiter: ';', layout: 'csv_two_headers', timeUnit: 'ms', declaredRateHz: 1000, speedColumn: null,
    channels: [{ column: 1, unit: 'g', axis: 'Radial' }],
  }, 900);
  assert.equal(actual.sampleRate, 1000);
  assert.equal(actual.channels[0].unit, 'm/s²');
  near(actual.channels[0].signal[19], .19 * 9.80665);
});

test('non-monotonic time identifies the original CSV row', async () => {
  await assert.rejects(parseMeasurement(new Blob(['time,accel,rpm\n0,1,1800\n0,2,1800']), mapping),
    error => error.code === 'TIMEBASE_INVALID' && error.row === 3);
});

test('CSV, XLSX and PDF generated from saved series have valid contents', async () => {
  const report = { version: 1, approvedAt: '2026-12-09T06:00:00Z', snapshot: {
    title: 'Жишиг дүгнэлт', conclusion: '30 ба 60 Гц-ийн оргил илэрсэн.', decisions: [],
    standardStatus: 'Үнэлж дуусаагүй', analyses: [{ id: 'reference', profileName: 'FFT / PSD', channels: [channel], evidence: run.evidence }],
  } };
  const vectors = run.series.map(item => ({ ...item, analysisId: 'reference' }));
  const csv = await makeExport('csv', report, vectors);
  assert.match((await csv.text()).slice(0, 230), /session,channel,method,x_unit,y_unit,x,y,analysis_id/);
  const xlsx = await makeExport('xlsx', report, vectors);
  const sheets = unzipSync(new Uint8Array(await xlsx.arrayBuffer()));
  assert.match(new TextDecoder().decode(sheets['xl/workbook.xml']), /Metadata.*Evidence.*WAVEFORM_1.*FFT_2.*PSD_3/);
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(await readFile(new URL('../public/fonts/NotoSans-Regular.ttf', import.meta.url)));
  try {
    const pdf = await makeExport('pdf', report, vectors);
    const document = await PDFDocument.load(await pdf.arrayBuffer());
    assert.equal(document.getTitle(), 'Жишиг дүгнэлт');
    assert.ok(document.getPageCount() >= 1);
  } finally { globalThis.fetch = fetch; }
});

test('V47 catalogue resolves exact RPM, ring, limit and coincident markers', async () => {
  const { bearingAt, readBearings, groupedReferences } = await import('../src/preview/bearings.js');
  const catalogue = new File(['manufacturer,designation,speed_rpm,limiting_speed_rpm,inner_bpfo_hz,inner_bsf_hz,inner_bdf_hz,outer_bpfo_hz,source_sheet,source_row\nFixture,A,720,1000,43.018,28.281,56.562,44.2,Fixture,8'],
    'bearings.csv');
  const [entry] = await readBearings(catalogue);
  const inner = bearingAt(entry, 720, 'inner');
  assert.deepEqual(inner.markers.map(mark => mark.hz), [28.281, 43.018, 56.562]);
  assert.equal(inner.sourceRow, 8);
  assert.equal(bearingAt(entry, 720, 'outer').markers[0].hz, 44.2);
  assert.equal(bearingAt(entry, 721, 'inner').issue, 'missing');
  assert.equal(bearingAt(entry, 1001, 'inner').issue, 'limit');
  const grouped = groupedReferences([
    { rpm: 720, label: 'A', color: '#365bd4', bearing: { markers: [{ name: 'BDF', hz: 24 }] } },
    { rpm: 1440, label: 'B', color: '#168068' },
  ], { min: 20, max: 25, showBearing: true, showShaft: true, orders: 2 });
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].label, '2× / BDF / 1×');
  assert.equal(grouped[0].sources, 'A · B');
  const tooClose = new File([(await catalogue.text()) + '\nFixture,A,720,,41,,,,'], 'duplicate.csv');
  await assert.rejects(readBearings(tooClose), /Duplicate RPM/);
});

test('converted Excel charts preserve numeric axes, RPM sources and the localized DSP name', async () => {
  const { convertedWorkbook } = await import('../src/preview/export.js');
  const record = { id: 'one', filename: 'Axis.csv', sourceSha256: 'hash', inputRevisionId: 'revision', channels: [{
    name: 'Axial', unit: 'm/s²', rpm: 1800, measuredRpm: 900, rpmSource: 'channel_override',
  }] };
  const vector = { x0: 0, xUnit: 'Hz', yUnit: 'm/s² peak', step: .2, pointCount: 3, values: [1, 2, 3] };
  const blob = await convertedWorkbook([{ record, vectors: [vector], profileId: 'v47-matlab-v1' }], { lang: 'en' });
  const items = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const decode = key => new TextDecoder().decode(items[key]);
  assert.match(decode('xl/charts/chart2.xml'), /scatterStyle val="smooth"/);
  assert.match(decode('xl/charts/chart2.xml'), /!\$A\$2:\$A\$4.*!\$B\$2:\$B\$4/);
  assert.match(decode('xl/worksheets/_rels/sheet2.xml.rels'), /Target="..\/drawings\/drawing2.xml"/);
  const metadata = decode('xl/worksheets/sheet1.xml');
  assert.match(metadata, /900.*1800.*channel_override/);
  assert.match(metadata, /MATLAB 5 s FFT · 0\.2 Hz · 22,050 Hz sampling/);
  assert.doesNotMatch(metadata, /v47/i);
  assert.match(decode('xl/worksheets/sheet2.xml'), /<c r="A3"><v>0.2<\/v><\/c>/);
});
