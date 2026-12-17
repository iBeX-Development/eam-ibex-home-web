import { modulePath } from '../module-paths.js';
import { measurementProvenance } from './measurement-provenance.js';
import { dspProfileName, isMatlab, matlabLevel } from './dsp-profiles.js';
import { operatingModeName } from './migration-format.js';
import { evidenceName } from './evidence-name.js';
import { flagText } from './measurement-issues.js';
import { assessmentStates } from './standard-assessment.js';
import { version } from '../build-info.js';
const csvMime = 'text/csv;charset=utf-8';
const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const cleanText = value => typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : value;
const cell = value => '"' + String(cleanText(value) ?? '').replaceAll('"', '""') + '"';
const csvRow = row => row.map(cell).join(',');
const xAt = (series, i) => series.axis ? series.axis[i] : series.x0 + series.step * i;

const metadataColumns = ('record_id file_path file_sha256 channel_ref dataset_id dataset_version equipment_id equipment_category specimen_id ' +
  'session_id point_id sensor_axis measured_at time_base_ref sampling_rate_hz signal_quantity signal_unit sensor_id sensor_mount ' +
  'calibration_ref operating_regime load_condition rpm rpm_source reference_shaft_id speed_trace_ref fault_label label_confidence ' +
  'fault_label_ref expert_spectrum_note quality_status quality_note trajectory_id failure_event_ref').split(' ');

export function measurementMetadata(record, lang = 'mn') {
  const provenance = measurementProvenance(record, record.manifest.provenance, record.manifest);
  const rows = record.channels.map(channel => {
    const values = {
      record_id: record.id, file_path: record.sourcePath ?? record.filename, file_sha256: record.sourceSha256,
      channel_ref: (record.sheet ? record.sheet + '/' : '') + 'column:' + (channel.sourceColumn + 1),
      dataset_id: record.sourceDataset?.dataset ?? 'sites-trial', dataset_version: record.sourceDataset?.version ?? version, equipment_id: record.equipmentId, equipment_category: record.equipmentCategory,
      session_id: record.sessionId, point_id: record.pointId, sensor_axis: channel.axis, measured_at: record.measuredAt,
      time_base_ref: record.manifest.xMode === 'implicit' ? 'sample-index/Fs'
        : (record.sheet ? record.sheet + '/' : '') + 'column:' + ((record.manifest.timeColumn ?? 0) + 1), sampling_rate_hz: record.sampleRate,
      signal_quantity: channel.quantity, signal_unit: channel.unit, sensor_id: record.sensorId, sensor_mount: record.sensorMount,
      calibration_ref: record.calibrationRef, operating_regime: operatingModeName(record.operatingMode, lang), load_condition: record.loadCondition,
      rpm: record.rpm, rpm_source: record.rpmSource ?? (record.rpm ? (record.manifest.speedColumn != null ? 'csv' : record.manifest.rpm != null ? 'manual' : 'session') : null),
      reference_shaft_id: record.shaftId, speed_trace_ref: record.speedSource?.filename ?? (record.manifest.speedColumn == null ? null : 'column:' + (record.manifest.speedColumn + 1)),
      specimen_id: provenance.specimenId, fault_label: provenance.faultLabel ?? 'unknown',
      label_confidence: provenance.labelConfidence, fault_label_ref: provenance.faultLabelRef,
      expert_spectrum_note: provenance.expertSpectrumNote, trajectory_id: provenance.trajectoryId, failure_event_ref: provenance.failureEventRef,
      quality_status: record.qualityStatus, quality_note: [record.qualityNote, ...record.flags.map(flag => flag.code)].filter(Boolean).join(' / '),
    };
    return csvRow(metadataColumns.map(column => values[column]));
  });
  return new Blob(['\uFEFF', metadataColumns.join(','), '\r\n', rows.join('\r\n')], { type: csvMime });
}

function csvExport(report, series) {
  const chunks = ['\uFEFFsession,channel,method,x_unit,y_unit,x,y,analysis_id,frequency_hz\r\n'];
  const runs = new Map(report.snapshot.analyses.map(run => [run.id, new Map(run.channels.map(channel => [channel.id, channel]))]));
  for (const vector of series) {
    const channel = runs.get(vector.analysisId).get(vector.channelId);
    const header = csvRow([channel.sessionName, channel.name, vector.method, vector.xUnit, vector.yUnit]);
    let buffer = [];
    for (let i = 0; i < vector.values.length; i++) {
      const count = vector.frequencies?.length;
      const x = count ? vector.times[Math.floor(i / count)] : xAt(vector, i);
      buffer.push([header, x, vector.values[i], vector.analysisId, count ? vector.frequencies[i % count] : ''].join(',') + '\r\n');
      if (buffer.length === 8192) { chunks.push(buffer.join('')); buffer = []; }
    }
    chunks.push(buffer.join(''));
  }
  return new Blob(chunks, { type: csvMime });
}

const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
function sheetRow(row, number) {
  return '<row r="' + number + '">' + row.map((value, j) => {
    const address = columnName(j) + number;
    return typeof value === 'number'
      ? '<c r="' + address + '"><v>' + value + '</v></c>'
      : '<c r="' + address + '" t="inlineStr"><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
  }).join('') + '</row>';
}

function* vectorRows(vector, start, end, label) {
  if (vector.format === 'matrix') {
    yield [label('Хугацаа (s)', 'Time (s)'), label('Давтамж (Hz)', 'Frequency (Hz)'), vector.yUnit];
    for (let i = start; i < end; i++) {
      const columns = vector.frequencies.length;
      yield [vector.times[Math.floor(i / columns)], vector.frequencies[i % columns], vector.values[i]];
    }
    return;
  }
  yield [vector.xUnit, vector.yUnit];
  for (let i = start; i < end; i++) yield [xAt(vector, i), vector.values[i]];
}

const reportLabel = lang => (mn, en) => lang === 'en' ? en : mn;
const assessmentLabel = (assessment, lang) => !assessment ? (lang==='en'?'General report · No standards assessment':'Ерөнхий тайлан · Стандартын үнэлгээгүй') : assessmentStates[assessment?.outcome ?? 'not_assessed']?.[lang === 'en' ? 1 : 0] ?? '—';
const statusName = (status, label) => ({
  DRAFT: label('Ноорог', 'Draft'), APPROVED: label('Баталсан', 'Approved'), SUPERSEDED: label('Өмнөх хувилбар', 'Superseded'),
})[status] ?? '—';

async function xlsxExport(report, vectors) {
  const { snapshot, lang } = report;
  const label = reportLabel(lang);
  const meta = [[label('Тайлан', 'Report'), snapshot.title, label('Хувилбар', 'Version'), report.version],
    [label('Дүгнэлт', 'Conclusion'), snapshot.conclusion],
    [label('Тайлангийн ID', 'Report ID'), report.id, label('Хувилбарын ID', 'Version ID'), report.versionId,
      label('Төлөв', 'Status'), statusName(report.status, label), 'SHA-256', report.snapshotSha256],
    [label('Зохиогч', 'Author'), snapshot.author, snapshot.authorId, label('Баталсан', 'Approved by'),
      report.approvedBy, report.approvedById, localTime(report.approvedAt, lang)]];
  const standard = snapshot.standardAssessment;
  meta.push([label('Стандарт', 'Standard'), assessmentLabel(standard, lang)]);
  if (standard) {
    meta.push([standard.source, standard.clause, standard.scope, standard.comparison, standard.recordedBy, standard.recordedById,
      localTime(standard.recordedAt, lang), standard.reference?.id, standard.reference?.version, standard.reference?.attachment?.sha256]);
    const scope = standard.reference?.applicability;
    if (scope && standard.evidenceIds?.length) meta.push([label('RMS дээд хязгаар', 'RMS limit'), scope.limit, scope.unit,
      scope.startHz, scope.endHz, standard.evidenceIds.join(' / ')]);
  }
  if (snapshot.ai) {
    const ai = snapshot.ai;
    meta.push([label('AI санал', 'AI suggestion'), ai.providerName, ai.model, localTime(ai.createdAt, lang), ai.runId,
      ai.evidenceHash, ai.evidenceIds.join(' / '), ai.receipt ? label('Баталгаажуулсан', 'Verified') : label('Өмнөх бүртгэл', 'Legacy entry')]);
  }
  for (const decision of snapshot.decisions) meta.push([label('Шинжээчийн шийдвэр', 'Expert decision'),
    decision.reason, decision.author, decision.authorId, localTime(decision.createdAt, lang), decision.id, decision.evidenceIds?.join(' / ')]);
  meta.push([], [label('Сесс', 'Session'), label('Суваг', 'Channel'), label('Дээж', 'Samples'), 'Fs Hz', label('Нэгж', 'Unit'),
    'RPM', label('Файл', 'Filename'), 'SHA-256', label('Оролтын хувилбар', 'Input revision'), label('Чанарын тэмдэглэгээ', 'Quality flags')]);
  const evidence = [[label('Арга', 'Method'), label('Сесс', 'Session'), label('Хэмжигдэхүүн', 'Quantity'),
    label('Давтамж Hz', 'Frequency Hz'), label('Эхлэл Hz', 'Start Hz'), label('Төгсгөл Hz', 'End Hz'),
    label('Утга', 'Value'), label('Нэгж', 'Unit'), label('Нотолгооны ID', 'Evidence ID'), label('Стандартын нотолгоо', 'Standard evidence')]];
  for (const run of snapshot.analyses) {
    const channels = new Map(run.channels.map(channel => [channel.id, channel]));
    for (const c of run.channels) meta.push([c.sessionName, c.name, c.sampleCount, c.sampleRate, c.unit, c.rpm, c.filename, c.sourceSha256,
      c.revisionId, (c.flags ?? []).map(flag => flagText(flag, lang)).join('\n')]);
    for (const e of run.evidence) evidence.push([e.method.toUpperCase(), channels.get(e.channelId)?.sessionName, evidenceName(e, lang === 'en'),
      e.frequency, e.startHz, e.endHz, e.value, e.unit, e.id, standard?.evidenceIds?.includes(e.id) ? label('Тийм', 'Yes') : '']);
  }
  const tables = [{ name: 'Metadata', rows: meta }, { name: 'Evidence', rows: evidence }];
  if (standard?.automatic) {
    const rows=[[label('Суваг','Channel'),label('Дугаар','Standard'),label('Хэвлэл','Edition'),label('Заалт','Clause'),
      label('Хувилбар','Version'),label('Эхлэл Hz','Start Hz'),label('Төгсгөл Hz','End Hz'),'RMS',label('Нэгж','Unit'),
      label('Дээд хязгаар','Limit'),label('Шалгуурын дүн','Rule result'),label('Арга','Method'),
      label('Нотолгооны ID','Evidence ID'),label('Шинжилгээ','Analysis'),label('Дүрмийн ID','Rule ID'),
      label('Төхөөрөмжийн ID','Asset ID'),label('Цэгийн ID','Point ID'),label('Хяналтын ID','Review ID'),
      label('Эх сурвалж','Source'),'SHA-256',label('Хэмжсэн RPM','Measured RPM'),label('Ачаалал','Load')]];
    for (const line of standard.lines) {
      const ref=standard.references.find(item=>item.id===line.refId);
      const channel=snapshot.analyses.find(r=>r.id===line.runId)?.channels.find(c=>c.id===line.channelId);
      for (const v of line.values) rows.push([line.label,line.code,line.edition,line.clause,line.version,line.startHz,line.endHz,
        v.value,line.unit,line.limit,assessmentLabel(line,lang),v.method,v.id,line.runId,line.refId,line.assetId,line.pointId,
        ref?.reviewId,ref?.url,ref?.attachment?.sha256,channel?.measuredRpm,channel?.loadCondition]);
    }
    tables.push({ name:'RMS',rows });
  }
  const dataRowsPerSheet = 1_048_575;
  for (const [i, vector] of vectors.entries()) {
    for (let first = 0; first < vector.values.length; first += dataRowsPerSheet) {
      const end = Math.min(first + dataRowsPerSheet, vector.values.length);
      const name = vector.method.toUpperCase() + '_' + (i + 1) + (first ? '_' + (first / dataRowsPerSheet + 1) : '');
      tables.push({ name, rows: vectorRows(vector, first, end, label) });
    }
  }
  return workbook(tables);
}

export function convertedWorkbook(entries, view = {}) {
  const label = reportLabel(view.lang ?? 'en');
  const metadata = [[label('Бүртгэл', 'Record'), label('Хуудас', 'Sheet'), label('Эх файл', 'Source'), label('Эхийн SHA-256', 'Source SHA-256'),
    label('Оролтын хувилбар', 'Input revision'), label('Амплитудын масштаб', 'Amplitude scale'), label('Профайл', 'Profile'),
    label('Эхлэх хугацаа', 'Time origin'), label('Эхний дээж', 'First source sample'), label('Эхийн дээж', 'Source samples'),
    label('Төхөөрөмж', 'Device'), label('Цэг', 'Point'), label('Үйлдвэрлэгч', 'Manufacturer'), label('Загвар', 'Model'),
    label('Хэмжсэн RPM', 'Measured RPM'), label('Шинжилгээний RPM', 'Analysis RPM'), label('RPM-ийн эх сурвалж', 'RPM source'),
    label('Эх нэгж', 'Source unit'), label('Холхивч', 'Bearing'), label('Холхивчны хувилбар', 'Bearing version'),
    label('Эргэлдэх цагираг', 'Rotating ring'), label('Лавлах RPM', 'Reference RPM'), label('Холхивчны эх', 'Bearing source'),
    label('Холхивчны Excel', 'Bearing workbook'), label('Холхивчны SHA-256', 'Bearing SHA-256'), label('Холхивчны хуудас', 'Bearing sheet'),
    label('Холхивчны мөр', 'Bearing row'), label('Холхивчны төлөв', 'Bearing status')]];
  const tables = [{ name: 'Metadata', rows: metadata }];
  if (['visible', 'selected'].includes(view.selection)) {
    metadata.push([label('Графикийн хүрээ', 'Chart scope'), view.selection === 'visible' ? label('Харагдаж буй', 'Visible') : label('Сонгосон', 'Selected'),
      label('Цуваа', 'Series'), entries.length, label('X хүрээ', 'X view'), view.x?.join(' – '),
      label('Y хүрээ', 'Y view'), view.y?.join(' – '), label('Y масштаб', 'Y scale'),
      view.log ? label('Логарифм', 'Logarithmic') : label('Шугаман', 'Linear')]);
  }
  for (const [index, { record, vectors, range, profileId, profileName }] of entries.entries()) {
    const base = record.sheet ?? record.filename.replace(/\.[^.]+$/, '');
    const safe = base.replace(/[\[\]:*?/\\'\x00-\x1f]/g, '_').trim();
    const name = 'M' + (index + 1) + ' ' + (safe || 'measurement').slice(0, 22);
    const first = vectors[0];
    for (let from = 0; from < first.pointCount; from += 1_048_575) {
      const number = 1 + from / 1_048_575;
      const sheetLabel = number === 1 ? name : name + '_' + number;
      const to = Math.min(first.pointCount, from + 1_048_575);
      const rows = function* () {
        yield [first.xUnit === 'Hz' ? label('Давтамж (Hz)', 'Frequency (Hz)') : label('Хугацаа (s)', 'Time (s)'),
          ...record.channels.map((channel, i) => channel.name + ' (' + vectors[i].yUnit + ')')];
        for (let i = from; i < to; i++) yield [xAt(first, i), ...vectors.map(series => series.values[i])];
      };
      const channel = record.channels[0];
      const bearing = channel.bearing;
      metadata.push([record.id, sheetLabel, record.originalSource?.name ?? record.sourcePath ?? record.filename,
        record.originalSource?.sha256 ?? record.sourceSha256,
        record.inputRevisionId, record.amplitudeScale ?? '', dspProfileName(profileId, view.lang, profileName ?? profileId ?? first.method.toUpperCase()), record.timeOrigin ?? '',
        range?.firstSample ?? 0, range?.sampleCount ?? record.sampleCount, record.equipmentCode, record.pointCode, record.manufacturer, record.model,
        channel.measuredRpm ?? record.rpm, channel.rpm ?? record.rpm, channel.rpmSource ?? record.rpmSource, channel.unit,
        bearing?.name, bearing?.version, bearing?.ring, bearing?.rpm, bearing?.source, bearing?.filename, bearing?.sha256,
        bearing?.sheet, bearing?.sourceRow, bearing?.issue]);
      tables.push({ name: sheetLabel, rows: rows(), chart: first.xUnit === 'Hz' ? { count: to - from, unit: first.yUnit, channels: record.channels, view } : null });
    }
  }
  // Keep full, lossless series (including DC) on the regular sheets. The companion
  // sheet deliberately follows the MATLAB workbook layout: C2=R, C3=name, C4=0.2 Hz.
  const columns=entries.flatMap(({record,vectors,profileId})=>isMatlab(profileId)
    ? vectors.map((v,i)=>({record,v,channel:record.channels[i],level:matlabLevel(v)})).filter(c=>c.level!=null) : []);
  if(columns.length){
    function* compatibility(){
      yield ['call_get_FFT.m', label('Суваг · нэгж','Channel · unit'), ...columns.map(c=>c.channel.name+' · '+c.channel.unit)];
      yield ['R · 0.2–2000.2 Hz', label('Скриптийн R · нийт RMS-ээс ялгаатай','Script R · distinct from overall RMS'), ...columns.map(c=>c.level)];
      yield ['Hz', label('Эх файл','Source file'), ...columns.map(c=>c.record.filename)];
      for(let k=1;k<55126;k++) yield [k/5,'',...columns.map(c=>c.v.values[k])];
    }
    tables.push({name:'VibrationLevel',rows:compatibility()});
  }
  return workbook(tables);
}

const chartNs = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const drawingNs = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const mainDrawingNs = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const relationXml = (type, target) => declaration + '<Relationships xmlns="' + packageRel +
  '"><Relationship Id="rId1" Type="' + rel + '/' + type + '" Target="' + target + '"/></Relationships>';
const columnName = i => i < 26 ? String.fromCharCode(65 + i) : columnName(Math.floor(i / 26) - 1) + columnName(i % 26);
function chartTitle(value) {
  return '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>' + xml(value) +
    '</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';
}
function scatterChart(name, { count, channels, unit, view }) {
  const range = column => xml("'" + name.replaceAll("'", "''") + "'!$" + column + '$2:$' + column + '$' + (count + 1));
  const graph = channels.map((channel, index) => {
    const ref = columnName(index + 1);
    return '<c:ser><c:idx val="' + index + '"/><c:order val="' + index + '"/><c:tx><c:v>' + xml(channel.name) +
      '</c:v></c:tx><c:marker><c:symbol val="none"/></c:marker><c:xVal><c:numRef><c:f>' + range('A') +
      '</c:f></c:numRef></c:xVal><c:yVal><c:numRef><c:f>' + range(ref) +
      '</c:f></c:numRef></c:yVal><c:smooth val="1"/></c:ser>';
  }).join('');
  const axis = (id, other, pos, title, range) => {
    const logarithmic = pos === 'l' && view?.log;
    const bounds = range ? '<c:max val="' + range[1] + '"/><c:min val="' + range[0] + '"/>' : '';
    return '<c:valAx><c:axId val="' + id + '"/><c:scaling>' + (logarithmic ? '<c:logBase val="10"/>' : '') +
      '<c:orientation val="minMax"/>' + bounds + '</c:scaling><c:delete val="0"/><c:axPos val="' + pos + '"/>' +
      (pos === 'l' ? '<c:majorGridlines/>' : '') + chartTitle(title) +
      '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="' + other +
      '"/><c:crosses val="autoZero"/></c:valAx>';
  };
  return declaration + '<c:chartSpace xmlns:c="' + chartNs + '" xmlns:a="' + mainDrawingNs + '"><c:chart>' +
    chartTitle(name) + '<c:plotArea><c:layout/><c:scatterChart><c:scatterStyle val="smooth"/><c:varyColors val="0"/>' +
    graph + '<c:axId val="10"/><c:axId val="20"/></c:scatterChart>' +
    axis(10, 20, 'b', reportLabel(view?.lang ?? 'en')('Давтамж (Hz)', 'Frequency (Hz)'), view?.x) + axis(20, 10, 'l', unit, view?.y) +
    '</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>';
}
function chartDrawing(index, columns) {
  const position = (tag, col, row) => '<xdr:' + tag + '><xdr:col>' + col + '</xdr:col><xdr:colOff>0</xdr:colOff>' +
    '<xdr:row>' + row + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:' + tag + '>';
  return declaration + '<xdr:wsDr xmlns:xdr="' + drawingNs + '" xmlns:a="' + mainDrawingNs + '"><xdr:twoCellAnchor>' +
    position('from', columns + 2, 1) + position('to', columns + 15, 21) +
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="1" name="Spectrum ' + index +
    '"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
    '<a:graphic><a:graphicData uri="' + chartNs + '"><c:chart xmlns:c="' + chartNs + '" xmlns:r="' + rel +
    '" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>';
}

export const referenceTemplate = headers => workbook([{ name: 'Bearings', rows: [headers] }]);

export async function workbook(tables) {
  const { Zip, ZipDeflate, strToU8 } = await import('fflate');
  const files = {};
  const types = [], sheets = [], links = [];
  const chunks = [];
  let resolveArchive, rejectArchive;
  const archive = new Promise((resolve, reject) => { resolveArchive = resolve; rejectArchive = reject; });
  const zip = new Zip((problem, data, final) => {
    if (problem) { rejectArchive(problem); return; }
    chunks.push(data);
    if (final) resolveArchive(new Blob(chunks, { type: xlsxMime }));
  });
  const addFile = path => {
    const file = new ZipDeflate(path, { level: 4 });
    zip.add(file);
    return file;
  };
  for (const [i, { name, rows, chart }] of tables.entries()) {
    const index = i + 1;
    const path = 'worksheets/sheet' + index + '.xml';
    types.push('<Override PartName="/xl/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    sheets.push('<sheet name="' + xml(name) + '" sheetId="' + index + '" r:id="rId' + index + '"/>');
    links.push('<Relationship Id="rId' + index + '" Type="' + rel + '/worksheet" Target="' + path + '"/>');
    const worksheet = addFile('xl/' + path);
    worksheet.push(strToU8(declaration + '<worksheet xmlns="' + spreadsheet + '" xmlns:r="' + rel + '"><sheetData>'));
    let batch = [], number = 0;
    for (const row of rows) {
      batch.push(sheetRow(row, ++number));
      if (batch.length === 2048) {
        worksheet.push(strToU8(batch.join('')));
        batch = [];
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    worksheet.push(strToU8(batch.join('') + '</sheetData>' + (chart ? '<drawing r:id="rId1"/>' : '') + '</worksheet>'), true);
    if (chart) {
      const drawings = 'drawings/drawing' + index + '.xml';
      const charts = 'charts/chart' + index + '.xml';
      types.push('<Override PartName="/xl/' + drawings + '" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>',
        '<Override PartName="/xl/' + charts + '" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>');
      files['xl/worksheets/_rels/sheet' + index + '.xml.rels'] = strToU8(relationXml('drawing', '../' + drawings));
      files['xl/' + drawings] = strToU8(chartDrawing(index, chart.channels.length + 1));
      files['xl/drawings/_rels/drawing' + index + '.xml.rels'] = strToU8(relationXml('chart', '../' + charts));
      files['xl/' + charts] = strToU8(scatterChart(name, chart));
    }
  }
  files['[Content_Types].xml'] = strToU8(declaration +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    types.join('') + '</Types>');
  files['_rels/.rels'] = strToU8(declaration + '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  files['xl/workbook.xml'] = strToU8(declaration + '<workbook xmlns="' + spreadsheet + '" xmlns:r="' + rel + '"><sheets>' + sheets.join('') + '</sheets></workbook>');
  files['xl/_rels/workbook.xml.rels'] = strToU8(declaration + '<Relationships xmlns="' + packageRel + '">' + links.join('') + '</Relationships>');
  for (const [path, bytes] of Object.entries(files)) addFile(path).push(bytes, true);
  zip.end();
  return archive;
}

const localTime = (value, lang) => !value ? '—' : new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'mn-MN', {
  timeZone: 'Asia/Ulaanbaatar', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));
const precision = value => Number.isFinite(value) ? Number(value.toPrecision(7)).toString() : '—';
async function pdfExport(report, vectors) {
  const { snapshot, lang } = report;
  const label = reportLabel(lang);
  const [{ PDFDocument, rgb }, { default: fontkit }, fontFile] = await Promise.all([
    import('pdf-lib'), import('@pdf-lib/fontkit'),
    fetch(modulePath('fonts/NotoSans-Regular.ttf')).then(result => {
      if (!result.ok) throw new Error('PDF-ийн фонт ачаалагдсангүй.');
      return result.arrayBuffer();
    }),
  ]);
  const doc = await PDFDocument.create();
  doc.setTitle(report.snapshot.title);
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontFile, { subset: true });
  const ink = rgb(.10, .21, .19), muted = rgb(.26, .36, .34), grid = rgb(.86, .91, .89);
  const palette = [rgb(.03,.45,.36), rgb(.20,.34,.70), rgb(.62,.30,.06), rgb(.56,.26,.48), rgb(.05,.39,.55), rgb(.37,.31,.65)];
  let page, y;
  function newPage() {
    page = doc.addPage([595.28, 841.89]);
    y = 791;
    page.drawText('iBeX Vibration · ' + label('Шинжилгээний тайлан', 'Analysis report'), { x: 45, y: 25, font, color: muted, size: 8 });
    page.drawText(String(doc.getPageCount()), { x: 545, y: 25, font, color: muted, size: 8 });
  }
  function block(text, size = 10, space = 7) {
    const limit = 504;
    const glyphs = String(text ?? '—').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
    for (const paragraph of glyphs.split(/\r?\n/)) {
      let line = '';
      const lines = [];
      for (const word of paragraph.split(/\s+/)) {
        const combined = line ? line + ' ' + word : word;
        if (line && font.widthOfTextAtSize(combined, size) > limit) { lines.push(line); line = word; }
        else line = combined;
      }
      lines.push(line);
      for (const lineText of lines) {
        let linePart = '';
        const fragments = [];
        for (const character of lineText) {
          if (linePart && font.widthOfTextAtSize(linePart + character, size) > limit) { fragments.push(linePart); linePart = character; }
          else linePart += character;
        }
        fragments.push(linePart);
        for (const fragment of fragments) {
          if (y < 54) newPage();
          page.drawText(fragment, { x: 45, y, size, font, color: ink });
          y -= size * 1.46;
        }
      }
    }
    y -= space;
  }

  const methodTitles = {
    fft: label('FFT · Оргил амплитуд', 'FFT · Peak amplitude'),
    psd: label('Welch PSD · Спектрийн нягт', 'Welch PSD · Power spectral density'),
    waveform: label('Долгион', 'Waveform'), spectrum: label('Импортолсон спектр', 'Imported spectrum'),
    imported_psd: label('Импортолсон PSD', 'Imported PSD'), trend: label('Тренд', 'Trend'),
    envelope: label('Дугтуйн спектр', 'Envelope spectrum'), order: label('Эрэмбийн спектр', 'Order spectrum'),
    stft: label('STFT · Цаг–давтамж', 'STFT · Time–frequency'), cwt: label('CWT · Цаг–давтамж', 'CWT · Time–frequency'),
  };

  function frame([xLow, xHigh], [yLow, yHigh], height) {
    const left = 110, width = 429, top = y;
    const at = (x, value) => ({ x: left + width * (x - xLow) / (xHigh - xLow),
      y: top - height + height * (value - yLow) / (yHigh - yLow) });
    for (let tick = 0; tick <= 4; tick++) {
      const h = yLow + tick * (yHigh - yLow) / 4;
      page.drawLine({ start: at(xLow, h), end: at(xHigh, h), thickness: .4, color: grid });
      page.drawText(precision(h), { x: 45, y: at(xLow, h).y - 2, size: 7, font, color: muted });
    }
    for (let tick = 0; tick <= 5; tick++) {
      const x = xLow + tick * (xHigh - xLow) / 5;
      const text = precision(x);
      page.drawLine({ start: at(x, yLow), end: at(x, yHigh), thickness: .4, color: grid });
      page.drawText(text, { x: at(x, yLow).x - font.widthOfTextAtSize(text, 7) / 2, y: top - height - 11, size: 7, font, color: muted });
    }
    y -= height + 23;
    return { at, left, width, top };
  }

  function graph(run, linked, title) {
    const count = linked.length;
    if (y < 245 + count * 12) newPage();
    block(title, 12);
    let yLow = Infinity, yHigh = -Infinity;
    const xLow = Math.min(...linked.map(series => xAt(series, 0)));
    const xHigh = Math.max(...linked.map(series => xAt(series, series.values.length - 1)));
    const paths = linked.map(series => {
      const size = series.values.length, buckets = Math.min(500, size);
      const path = [];
      for (let bucket = 0; bucket < buckets; bucket++) {
        const first = Math.floor(bucket * size / buckets), end = Math.floor((bucket + 1) * size / buckets);
        let high = first, low = first;
        for (let i = first + 1; i < end; i++) {
          if (series.values[i] > series.values[high]) high = i;
          if (series.values[i] < series.values[low]) low = i;
        }
        path.push(...[...new Set([low, high].sort((a, b) => a - b))].map(i => [xAt(series, i), series.values[i]]));
        yLow = Math.min(yLow, series.values[low]);
        yHigh = Math.max(yHigh, series.values[high]);
      }
      return path;
    });
    const padding = yHigh > yLow ? (yHigh - yLow) * .05 : Math.max(Math.abs(yHigh) * .05, .000001);
    const floor = yLow >= 0 && linked[0].xUnit !== 's' ? 0 : yLow - padding;
    const { at } = frame([xLow, xHigh > xLow ? xHigh : xLow + 1], [floor, yHigh + padding], 116);
    paths.forEach((path, index) => {
      const color = palette[index % palette.length];
      if (path.length === 1) page.drawCircle({ ...at(...path[0]), size: 1.8, color });
      for (let i = 1; i < path.length; i++) page.drawLine({
        start: at(...path[i - 1]), end: at(...path[i]), thickness: .65, color, ...(index % 2 ? { dashArray: [3, 2] } : {}),
      });
    });
    block('X · ' + linked[0].xUnit + '     Y · ' + linked[0].yUnit, 8, 2);
    linked.forEach((series, index) => {
      const source = run.channels.find(item => item.id === series.channelId);
      page.drawLine({ start: { x: 45, y: y + 2 }, end: { x: 60, y: y + 2 }, color: palette[index % palette.length], thickness: 1.2 });
      page.drawText([source.sessionName, source.name].join(' · ').slice(0, 88), { x: 68, y, size: 8, font, color: ink });
      y -= 12;
    });
    y -= 11;
  }

  function heatmap(vector, title) {
    if (y < 270) newPage();
    block(title, 12);
    const { times, frequencies, values } = vector;
    const columns = Math.min(56, times.length), rows = Math.min(22, frequencies.length), height = 118;
    const cells = new Float64Array(columns * rows).fill(-Infinity);
    for (let t = 0; t < times.length; t++) for (let f = 0; f < frequencies.length; f++) {
      const column = Math.floor(t * columns / times.length), row = Math.floor(f * rows / frequencies.length);
      const index = row * columns + column;
      cells[index] = Math.max(cells[index], values[t * frequencies.length + f]);
    }
    const low = Math.min(...cells), high = Math.max(...cells);
    const freqLow = frequencies[0], freqHigh = frequencies.at(-1), timeLow = times[0], timeHigh = times.at(-1);
    const fMax = freqHigh > freqLow ? freqHigh : freqLow + 1;
    const tMax = timeHigh > timeLow ? timeHigh : timeLow + 1;
    const { at, left, width } = frame([timeLow, tMax], [freqLow, fMax], height);
    function color(value) {
      const fraction = high > low ? (value - low) / (high - low) : .55;
      return rgb(.10 + .85 * fraction, .20 + .56 * fraction, .39 - .20 * fraction);
    }
    for (let row = 0; row < rows; row++) {
      // CWT bins are spaced by scale. Use the frequencies themselves for the vertical placement.
      const lower = row === 0 ? freqLow : frequencies[Math.ceil(row * frequencies.length / rows)];
      const upper = row === rows - 1 ? fMax : frequencies[Math.ceil((row + 1) * frequencies.length / rows)];
      for (let col = 0; col < columns; col++) {
        const start = col === 0 ? timeLow : times[Math.ceil(col * times.length / columns)];
        const end = col === columns - 1 ? tMax : times[Math.ceil((col + 1) * times.length / columns)];
        const startAt = at(start, lower), endAt = at(end, upper);
        page.drawRectangle({ ...startAt, width: endAt.x - startAt.x + .1, height: endAt.y - startAt.y + .1,
          color: color(cells[row * columns + col]) });
      }
    }
    for (let i = 0; i < 5; i++) page.drawRectangle({
      x: left + width - 12 * (5 - i), y: y - 1, width: 12, height: 8, color: color(low + (high - low) * i / 4),
    });
    block('X · s     Y · Hz     ' + label('Өнгө', 'Colour') + ' · ' + precision(low) + '–' + precision(high) + ' ' + vector.yUnit, 8, 10);
  }

  newPage();
  block(snapshot.title, 20, 5);
  block(label('Хувилбар', 'Version') + ' v' + report.version + ' · ' + label('Баталсан', 'Approved by') + ' ' +
    [report.approvedBy, localTime(report.approvedAt, lang)].filter(Boolean).join(' · '), 9, 5);
  for (const [title, value] of [[label('Тайлангийн ID', 'Report ID'), report.id], [label('Хувилбарын ID', 'Version ID'), report.versionId],
    [label('Баталсан хэрэглэгчийн ID', 'Approver ID'), report.approvedById], ['SHA-256', report.snapshotSha256]]) {
    if (value) block(title + ' · ' + value, 8, 1);
  }
  block(label('Дүгнэлт', 'Conclusion'), 13, 4);
  block(snapshot.conclusion, 10, 13);
  if (snapshot.ai) {
    const ai = snapshot.ai;
    block(label('AI саналын гарал үүсэл', 'AI suggestion provenance'), 12, 4);
    block([ai.providerName, ai.model, localTime(ai.createdAt, lang), ai.receipt
      ? label('Баталгаажуулсан', 'Verified') : label('Өмнөх бүртгэл', 'Legacy entry')].join(' · '), 9, 3);
    block([ai.runId, ai.evidenceHash, ai.evidenceIds.join(' / ')].join('\n'), 8);
  }
  for (const decision of snapshot.decisions) {
    block(label('Шинжээчийн шийдвэр', 'Expert decision'), 13, 4);
    block([decision.author, localTime(decision.createdAt, lang), decision.reason, decision.id].filter(Boolean).join(' · '));
    if (decision.authorId) block(label('Хэрэглэгчийн ID', 'Actor ID') + ' · ' + decision.authorId, 8, 2);
    if (decision.evidenceIds?.length) block(label('Нотолгооны ID', 'Evidence IDs') + ' · ' + decision.evidenceIds.join(' / '), 8);
  }
  for (const run of snapshot.analyses) {
    block(dspProfileName(run.profileId, lang, run.profileName), 13);
    const groups = new Map();
    for (const vector of vectors.filter(series => series.analysisId === run.id && series.values.length)) {
      const title = methodTitles[vector.method] ?? vector.method.toUpperCase();
      if (vector.format === 'matrix') {
        const channel = run.channels.find(channel => channel.id === vector.channelId);
        heatmap(vector, title + ' · ' + channel.name);
      } else {
        const key = JSON.stringify([title, vector.xUnit, vector.yUnit]);
        if (!groups.has(key)) groups.set(key, { title, vectors: [] });
        groups.get(key).vectors.push(vector);
      }
    }
    for (const { title, vectors } of groups.values()) graph(run, vectors, title);
    for (const c of run.channels) {
      block([c.equipmentCode, c.sessionName, c.name, c.axis].filter(Boolean).join(' · '), 12, 4);
      block([c.filename, c.sampleRate ? 'Fs ' + c.sampleRate + ' Hz' : null,
        c.sampleCount + ' ' + label('дээж', 'samples'), 'v' + c.version].filter(Boolean).join(' · '), 9);
      block('SHA-256 ' + c.sourceSha256, 8);
      for (const e of run.evidence.filter(value => value.channelId === c.id && value.kind !== 'harmonic')) {
        block(evidenceName(e, lang === 'en') + (e.frequency != null ? ' · ' + precision(e.frequency) + ' Hz' : '') +
          ' · ' + precision(e.value) + ' ' + e.unit, 9, 2);
      }
      for (const flag of c.flags ?? []) block(flagText(flag, lang), 9, 3);
    }
  }
  const standards = snapshot.standardAssessment;
  block(label('Стандартын үнэлгээ', 'Standard assessment') + ' · ' + assessmentLabel(standards, lang), 10);
  if (standards?.automatic) {
    for (const line of standards.lines) {
      const ref=standards.references.find(item=>item.id===line.refId);
      block([line.label,assessmentLabel(line,lang)].join(' · '),10);
      block([line.code,line.edition,line.clause,'v'+line.version,line.startHz+'–'+line.endHz+' Hz'].join(' · '),9);
      for (const v of line.values) block(['RMS '+v.value+' '+line.unit,(v.value>line.limit?'> ':'≤ ')+line.limit+' '+line.unit,v.method,v.id].join(' · '),9);
      block([line.runId,ref?.reviewId,ref?.attachment?.sha256].filter(Boolean).join(' · '),8);
    }
    block([standards.recordedBy,localTime(standards.recordedAt,lang)].join(' · '),9);
  } else if (standards) {
    block([standards.source, standards.clause].join(' · '), 10);
    block(standards.scope, 10);
    block(standards.comparison, 10);
    if (standards.reference) block([standards.reference.edition, 'v' + standards.reference.version, standards.reference.attachment?.sha256].filter(Boolean).join(' · '), 9);
    if (standards.reference?.applicability && standards.evidenceIds?.length) {
      const { startHz, endHz, limit, unit } = standards.reference.applicability;
      block('RMS · ' + startHz + '–' + endHz + ' Hz · ≤ ' + limit + ' ' + unit, 9);
      const ids = new Set(standards.evidenceIds);
      for (const run of snapshot.analyses) for (const row of run.evidence.filter(row => ids.has(row.id))) {
        const channel = run.channels.find(item => item.id === row.channelId);
        block([channel?.sessionName, channel?.axis, evidenceName(row, lang === 'en'), row.value + ' ' + row.unit].filter(Boolean).join(' · '), 9);
      }
    }
    block([standards.recordedBy, localTime(standards.recordedAt, lang)].filter(Boolean).join(' · '), 9);
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

export function makeExport(format, report, vectors) {
  if (format === 'csv') return csvExport(report, vectors);
  if (format === 'xlsx') return xlsxExport(report, vectors);
  if (format === 'pdf') return pdfExport(report, vectors);
  throw new Error('CSV, XLSX эсвэл PDF формат сонгоно уу.');
}
