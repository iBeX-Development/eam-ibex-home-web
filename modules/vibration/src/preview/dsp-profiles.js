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
  MATLAB_WAVE_REQUIRED: ['MATLAB FFT-д хугацааны долгион сонгоно уу.','Choose a time waveform for MATLAB FFT.'],
  MATLAB_WINDOW_REQUIRED: ['MATLAB FFT-д 5 секунд буюу 110 250 дээжээс багагүй дохио сонгоно уу.','MATLAB FFT needs at least 5 s (110,250 samples).'],
  MATLAB_FULL_RECORD_REQUIRED: ['Бүтэн жигд бичлэг сонгоно уу. MATLAB FFT нь нийт дунджийг хасаж эхний 5 секундийг ашиглана.','Choose a full uniform recording. MATLAB FFT subtracts the full mean and uses the first 5 s.'],
  V47_SAMPLE_RATE_REQUIRED: ['MATLAB 5 с профайл 22 050 Гц сорьцлолт шаарддаг.', 'The MATLAB 5 s profile requires a 22,050 Hz sampling rate.'],
  V47_FULL_RECORD_REQUIRED: ['Тэгш өнцөгт цонхтой FFT-д бүтэн жигд цуваа сонгоно уу.', 'Rectangular-window FFT requires the complete uniform series.'],
  V47_RPM_REQUIRED: ['Сонгосон профайлд цуваа бүрийн хэмжсэн RPM 0-ээс их байх ёстой.',
    'The selected profile requires positive measured RPM for every series.'],
};

// Selection and measurement export must use the same sampling and window rules.
export const MATLAB_HINT = 'matlab-five-second-v1';
export const isMatlab = id => id === V47_MATLAB || id === MATLAB_HINT;
export function matlabIssue(r) {
  if (r.signalKind && r.signalKind !== 'waveform') return 'MATLAB_WAVE_REQUIRED';
  if (r.sampleRate !== 22050) return 'V47_SAMPLE_RATE_REQUIRED';
  if (r.sampleCount < 110250) return 'MATLAB_WINDOW_REQUIRED';
  if (!r.uniformRanges?.some(v=>v.firstSample===0 && v.sampleCount===r.sampleCount)) return 'MATLAB_FULL_RECORD_REQUIRED';
  return '';
}
export function recommendedProfile(records) {
  return records.length && records.every(r => isMatlab(r.manifest?.analysisProfile) && !matlabIssue(r))
    ? V47_MATLAB : 'hann-welch-v1';
}
export function requiresMeasuredRpm(profile, bearingId) {
  return profile===V47_FFT || (isMatlab(profile) && !!bearingId);
}

// Reproduce call_get_FFT.m, including both endpoints in z(2:10002,2).
// This is the script-specific R, not a time RMS or a Welch overall.
export function matlabLevel(series) {
  if (series.method!=='fft' || series.x0!==0 || series.step!==0.2 ||
      series.values?.length!==55126 || series.axis) return null;
  const s=series.values;
  let total=0;
  for(let i=1;i<=10001;i++)total+=s[i]**2;
  const level=Math.sqrt(s[1]**2+2*total+s[10001]**2);
  return Number.isFinite(level) ? level : null;
}
