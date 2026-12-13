import { numericCell } from './import-tables.js';

function displayBound(value, precision) {
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude < 0.001 || magnitude >= 1e8)) {
    const [mantissa, exponent] = value.toExponential(precision - 1).split('e');
    return Number(mantissa) + 'e' + Number(exponent);
  }
  return String(Number(value.toPrecision(precision)));
}

export function chartValue(value) {
  return Number.isFinite(value) ? displayBound(value, 6) : '—';
}

export function axisFields(range) {
  if (!range) return ['', ''];
  for (let precision = 8; precision <= 17; precision++) {
    const labels = range.map(value => displayBound(value, precision));
    if (labels[0] !== labels[1]) return labels;
  }
  return range.map(String);
}

export function readAxisFields(fields, appliedRange) {
  const displayed = axisFields(appliedRange);
  return fields.map((field, index) => {
    const value = field.trim().replace('−', '-');
    if (appliedRange && value === displayed[index]) return appliedRange[index];
    return numericCell(value, value.includes(',') ? ',' : '.');
  });
}

export function axisRangeIssue(range, constraint) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite)) return 'number';
  const [low, high] = range;
  if (high <= low) return 'order';
  if (constraint === 'positive' && low <= 0) return 'positive';
  if (constraint === 'nonnegative' && low < 0) return 'nonnegative';
  return '';
}
