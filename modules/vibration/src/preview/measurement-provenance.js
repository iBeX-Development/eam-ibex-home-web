export const referenceSha = '9472d30c494f32d70cb19f26e0da8926be6b5ac9d11f0b178ab29296fb7756dc';

export const provenanceFields = [
  ['specimenId', 'specimen_id', 160], ['faultLabel', 'fault_label', 80],
  ['labelConfidence', 'label_confidence', 100], ['faultLabelRef', 'fault_label_ref', 360],
  ['expertSpectrumNote', 'expert_spectrum_note', 800], ['trajectoryId', 'trajectory_id', 160],
  ['failureEventRef', 'failure_event_ref', 360],
];

export function measurementProvenance(...sources) {
  const result = {};
  for (const [field, column, max] of provenanceFields) {
    for (const source of sources) {
      if (!source || (!Object.hasOwn(source, field) && !Object.hasOwn(source, column))) continue;
      const value = Object.hasOwn(source, field) ? source[field] : source[column];
      if (value === null) { result[field] = null; break; }
      if (typeof value !== 'string') continue;
      const text = value.trim();
      if (text.length > max) throw Object.assign(new Error(column + ' · ' + max + ' тэмдэгт хүртэл. / Character limit exceeded.'), {
        code: 'PROVENANCE_TOO_LONG', status: 422,
      });
      result[field] = text || null;
      break;
    }
  }
  return result;
}
