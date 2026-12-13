import { analyzeSignals, parseMeasurement } from './dsp.js';
import { inspectTable } from './import-tables.js';
import { extractArchive } from './archive-import.js';

self.onmessage = async ({ data }) => {
  try {
    let result;
    if (data.type === 'INSPECT') result = await inspectTable(data.file, data.options, data.known);
    else if (data.type === 'ARCHIVE') result = await extractArchive(data.file);
    else if (data.type === 'IMPORT') result = await parseMeasurement(data.file, data.manifest, data.sessionRpm, data.speedFile);
    else if (data.type === 'EXPORT') {
      const { makeExport, convertedWorkbook } = await import('./export.js');
      result = data.entries ? await convertedWorkbook(data.entries, data.view) : await makeExport(data.format, data.report, data.vectors);
    }
    else result = analyzeSignals(data.inputs, data.methods, data.bands, data.profileId, data.advanced);
    const buffers = data.type === 'IMPORT'
      ? [result.time.buffer, result.speedTrace?.buffer, ...result.channels.map(channel => channel.signal.buffer)].filter(Boolean)
      : data.type === 'ANALYSIS' ? result.series.flatMap(series => [series.values.buffer, series.axis?.buffer]).filter(Boolean) : [];
    self.postMessage({ result }, [...new Set(buffers)]);
  } catch (issue) {
    self.postMessage({ issue: {
      code: issue.code ?? 'DSP_ERROR', detail: issue.detail ?? issue.message,
      row: issue.row, path: issue.path, channelRef: issue.channelRef,
    } });
  }
};
