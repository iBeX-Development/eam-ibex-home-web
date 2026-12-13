export const V47_FFT = 'v47-rectangular-v1';
export const V47_MATLAB = 'v47-matlab-v1';
export const isV47Profile = id => id === V47_FFT || id === V47_MATLAB;

const names = {
  'hann-welch-v1': ['Жишиг FFT / Welch PSD', 'Standard FFT / Welch PSD'],
  [V47_FFT]: ['FFT · Тэгш өнцөгт цонх', 'FFT · Rectangular window'],
  [V47_MATLAB]: ['MATLAB 5 с FFT · 0.2 Гц · 22 050 Гц сорьцлолт',
    'MATLAB 5 s FFT · 0.2 Hz · 22,050 Hz sampling'],
  'matlab-five-second-v1': ['MATLAB 5 с FFT · 0.2 Гц / Welch PSD', 'MATLAB 5 s FFT · 0.2 Hz / Welch PSD'],
};
export const dspProfileName = (id, lang = 'mn', fallback = id ?? '') => names[id]?.[lang === 'en' ? 1 : 0] ?? fallback;

export const dspProfileIssues = {
  V47_SAMPLE_RATE_REQUIRED: ['MATLAB 5 с профайл 22 050 Гц сорьцлолт шаарддаг.', 'The MATLAB 5 s profile requires a 22,050 Hz sampling rate.'],
  V47_FULL_RECORD_REQUIRED: ['Тэгш өнцөгт цонхтой FFT-д бүтэн жигд цуваа сонгоно уу.', 'Rectangular-window FFT requires the complete uniform series.'],
  V47_RPM_REQUIRED: ['Сонгосон профайлд цуваа бүрийн хэмжсэн RPM 0-ээс их байх ёстой.',
    'The selected profile requires positive measured RPM for every series.'],
};
