export const measurementIssueLabels = {
  CONSTANT_SIGNAL: ['Суваг тогтмол утгатай байна.', 'The channel has a constant value.'],
  POSSIBLE_CLIPPING: ['Дохионы захын утга олноор давтагдсан.', 'Repeated extreme values indicate possible clipping.'],
  TIMEBASE_IRREGULAR: ['Хугацааны завсар жигд бус. FFT/PSD-д жигд хэсгийг хэрэглэнэ.', 'The time steps are uneven. FFT and PSD use uniformly sampled sections.'],
  RPM_INVALID: ['RPM баганад тэг эсвэл сөрөг хурд байна.', 'The RPM column contains zero or negative speeds.'],
  RPM_VARIATION: ['RPM 2%-иас их өөрчлөгдсөн.', 'RPM varied by more than 2%.'],
  RPM_UNAVAILABLE: ['Гармоник ашиглахын тулд RPM оруулна уу.', 'Enter RPM to use harmonics.'],
  REFERENCE_ONLY: ['Сургалтын жишиг өгөгдөл.', 'Synthetic reference for training.'],
};

export function flagText(flag, lang = 'mn') {
  const english = lang === 'en';
  const labels = measurementIssueLabels[flag.code];
  if (labels) return labels[english ? 1 : 0];
  const bilingual = flag.detail?.split(' / ');
  return bilingual?.length === 2 ? bilingual[english ? 1 : 0] : flag.detail ?? flag.code;
}
