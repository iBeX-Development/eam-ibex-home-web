import { operatingModeKey } from './migration-format.js';
import { calibrationApplies } from './calibration.js';

export const assessmentStates = {
  not_assessed: ['Үнэлж дуусаагүй', 'Not assessed'],
  out_of_scope: ['Хамрахгүй', 'Out of scope'],
  meets: ['Хангасан', 'Meets'],
  fails: ['Хангаагүй', 'Does not meet'],
};
export const metricNames = {
  acceleration: ['Хурдатгал', 'Acceleration'],
  velocity: ['Хурд', 'Velocity'],
  displacement: ['Шилжилт', 'Displacement'],
};
const normalize = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const same = (a, b) => !!normalize(a) && normalize(a) === normalize(b);
const filled = value => typeof value === 'string' && Boolean(value.trim());
const validHz = value => Number.isFinite(value) && value >= 0;
export const isConformance = outcome => outcome === 'meets' || outcome === 'fails';

export function assessmentScope(value) {
  if (!value || typeof value !== 'object' || Object.values(value).every(field => field == null || field === '')) return null;
  const { equipment, point, axis, regime, quantity, unit, startHz, endHz, limit } = value;
  if ([equipment, point, axis, regime, unit].some(field => !filled(field) || field.length > 160) ||
      !Object.hasOwn(metricNames, quantity) || !validHz(startHz) || !validHz(endHz) || startHz >= endHz || !validHz(limit)) {
    throw Object.assign(new Error('Хамрах хүрээний код, RMS нэгж, давтамжийн зурвас, дээд хязгаарыг бүрэн бөглөнө үү. / Complete the applicability codes, RMS unit, frequency band and upper limit.'),
      { code: 'STANDARD_SCOPE_INVALID', status: 422 });
  }
  return { equipment: equipment.trim(), point: point.trim(), axis: axis.trim(), regime: regime.trim(), quantity,
    unit: unit.trim(), startHz, endHz, limit };
}

export function applicableEvidence(reference, entries) {
  const scope = reference?.applicability;
  if (!scope) return [];
  return entries.filter(({ channel, row }) =>
    [channel.equipmentId, channel.equipmentCode, channel.equipmentCategory].some(code => same(scope.equipment, code)) &&
    [channel.pointId, channel.pointCode].some(code => same(scope.point, code)) &&
    same(scope.axis, channel.axis) && same(operatingModeKey(scope.regime), operatingModeKey(channel.operatingMode)) &&
    same(scope.quantity, channel.quantity) && same(scope.unit, channel.unit) && same(scope.unit, row.unit) &&
    calibrationApplies(channel.calibration, channel.pointId, channel.sensorId, channel.measuredAt) &&
    same(channel.calibration.unit, channel.unit) && !channel.synthetic && !channel.flags?.some(flag =>
      ['REFERENCE_ONLY', 'IOT_QUALITY', 'CONSTANT_SIGNAL', 'POSSIBLE_CLIPPING', 'SENSOR_RANGE_EXCEEDED', 'SENSOR_RANGE_BOUNDARY'].includes(flag.code) &&
      (flag.channelRef == null || Number(flag.channelRef) === channel.sourceColumn)) &&
    ['psd', 'imported_psd'].includes(row.method) && row.kind === 'band' &&
    row.startHz === scope.startHz && row.endHz === scope.endHz && validHz(row.value));
}
