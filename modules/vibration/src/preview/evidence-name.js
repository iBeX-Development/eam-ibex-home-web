export function evidenceName(row, english = false) {
  const name = (mn, en) => english ? en : mn;
  if (row.kind === 'peak') return name('Оргил', 'Peak');
  if (row.kind === 'band') return name('Зурвасын RMS', 'Band RMS') + ' · ' + row.startHz + '–' + row.endHz + ' Hz';
  if (row.kind === 'overall') return row.method === 'psd'
    ? name('Welch PSD RMS · дундаж хассан', 'Welch PSD RMS · mean removed')
    : name('Импортолсон PSD-ийн RMS', 'Imported PSD RMS');
  if (row.kind === 'waveform_rms') return name('Долгионы RMS · DC орсон', 'Waveform RMS · includes DC');
  if (row.kind === 'minimum') return name('Трендийн хамгийн бага', 'Trend minimum');
  if (row.kind === 'maximum') return name('Трендийн хамгийн их', 'Trend maximum');
  if (row.kind === 'latest') return name('Трендийн сүүлийн утга', 'Latest trend value');
  if (row.kind === 'spectrum_max') return name('Спектрийн максимум', 'Spectrum maximum');
  if (row.kind === 'psd_max') return name('PSD-ийн максимум', 'PSD maximum');
  if (row.kind === 'map_max') return name('Цаг–давтамжийн максимум', 'Time–frequency maximum');
  if (row.kind === 'order_peak') return name('Эрэмбийн оргил', 'Order peak') + ' · ' + Number(row.order.toPrecision(6)) + '×';
  return row.label;
}
