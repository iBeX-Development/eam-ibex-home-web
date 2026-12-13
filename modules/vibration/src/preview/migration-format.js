export const migrationFormat = 'ibex-measurements-v1';
export const legacyMigrationFormat = 'ibex-v47-measurements-v1';

const modes = {
  steady: ['Тогтвортой', 'Steady'],
  v47: ['Ажиллагааны горим бүртгэгдээгүй', 'Operating mode not recorded'],
};

export function operatingModeKey(value) {
  if (typeof value !== 'string') return value ?? null;
  const key = value.trim().toLowerCase();
  if (key === 'steady' || key === 'тогтвортой') return 'steady';
  if (key === 'v47') return 'v47';
  return value;
}

export function operatingModeName(value, lang = 'mn') {
  const key = operatingModeKey(value);
  return Object.hasOwn(modes, key) ? modes[key][lang === 'en' ? 1 : 0] : value;
}
