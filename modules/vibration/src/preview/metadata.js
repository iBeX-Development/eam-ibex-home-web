// Drop large payloads and internal index keys from shallow public or backup views.
export function withoutFields(row,...fields) {
  const copy={...row};
  for(const field of fields)delete copy[field];
  return copy;
}
