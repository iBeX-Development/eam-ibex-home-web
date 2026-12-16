export const catalog = [
  { id: 'P-01', code: 'P-01', name: 'Насос P-01', category: 'Суурин насос', categoryCode: 'stationary_pump_compressor', manufacturer: 'Жишиг лаборатори',
    model: 'Drive A', description: 'Суурин төхөөрөмжийн туршилтын цэг' },
  { id: 'M-03', code: 'M-03', name: 'Хөдөлгүүр M-03', category: 'Цахилгаан хөдөлгүүр', categoryCode: 'test_bench', manufacturer: 'Жишиг лаборатори',
    model: 'Motor B', description: 'Хөдөлгүүрийн хэмжилтийн лавлагаа' },
];
export const points = [
  { id: 'P01-M1', equipmentId: 'P-01', code: 'М1', name: 'Хөтлөгч талын холхивч', axis: 'Radial', shaftId: 'P-01-shaft', shaftName: 'Насосны гол', sensorLabel: 'ACC-01' },
  { id: 'P01-M2', equipmentId: 'P-01', code: 'М2', name: 'Эсрэг талын холхивч', axis: 'Axial', shaftId: 'P-01-shaft', shaftName: 'Насосны гол', sensorLabel: 'ACC-02' },
  { id: 'M03-A1', equipmentId: 'M-03', code: 'А1', name: 'Хөдөлгүүрийн урд цэг', axis: 'Radial', shaftId: 'M-03-shaft', shaftName: 'Хөдөлгүүрийн гол', sensorLabel: 'ACC-03' },
];
