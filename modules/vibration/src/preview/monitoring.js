import { calibrationApplies } from './calibration.js';
import { dspProfileName } from './dsp-profiles.js';
import { operatingModeKey } from './migration-format.js';

export function monitoringRows(run, readings = new Map()) {
  if (run.status !== 'SUCCEEDED') return [];
  const channels = new Map((run.channels ?? []).map(channel => [channel.id, channel]));
  const ranges = new Map((run.ranges ?? []).map(range => [range.channelId, range]));
  return (run.evidence ?? []).filter(row => ['psd', 'imported_psd'].includes(row.method) && row.kind === 'overall')
    .flatMap(evidence => {
      const channel = channels.get(evidence.channelId);
      if (!channel?.recordId || typeof channel.measuredAt !== 'string' || !Number.isFinite(evidence.value)) return [];
      const reading = readings.get(channel.revisionId);
      const dataset = channel.sourceDataset ?? reading?.sourceDataset;
      const source = channel.synthetic === true ? 'synthetic' : dataset?.dataset ? 'dataset' : 'measurement';
      const datasetId = dataset?.dataset ?? null, datasetVersion = dataset?.version ?? null;
      const regime = operatingModeKey(channel.operatingMode ?? reading?.operatingMode);
      const load = channel.loadCondition ?? reading?.loadCondition ?? null;
      const rpm = channel.measuredRpm ?? reading?.rpm ?? null;
      const sampleRate = channel.sampleRate ?? reading?.sampleRate ?? null;
      const range = ranges.get(channel.id);
      const window = range ? [range.firstSample, range.sampleCount] : null;
      const sensor = channel.sensorId ?? reading?.sensorId ?? reading?.sensorLabel ?? null;
      const calibration = channel.calibration ?? reading?.calibration;
      const calibrationRef = calibration?.number ?? channel.calibrationRef ?? reading?.calibrationRef ?? null;
      const calibrationVerified = calibrationApplies(calibration, channel.pointId ?? reading?.pointId, sensor, channel.measuredAt)
        && calibration.unit === channel.unit;
      const group = JSON.stringify([channel.equipmentId ?? channel.equipmentCode, channel.pointId ?? channel.pointCode,
        channel.axis, channel.name, channel.sourceColumn ?? null, sensor, calibration?.id ?? calibrationRef, calibrationVerified,
        source, datasetId, datasetVersion, regime, load, rpm, sampleRate, window, evidence.method, evidence.unit, run.profileId, run.profileVersion]);
      return [{ group, recordId: channel.recordId, session: channel.sessionName, time: channel.measuredAt,
        channelLabel: [channel.equipmentCode, channel.pointCode, channel.name, channel.axis, evidence.unit].join(' · '),
        source, datasetId, datasetVersion, regime, load, rpm, sensor, calibrationRef, calibrationVerified,
        window, sampleRate, method: evidence.method, profile: dspProfileName(run.profileId, 'mn', run.profileName),
        profileId: run.profileId, profileVersion: run.profileVersion, unit: evidence.unit, value: evidence.value, analysisId: run.id }];
    });
}
