// Shared by the registration form, model catalogue and spreadsheet import.
export const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
export const norm = value => clean(value).normalize('NFKC').toLowerCase();
export const placeKeys = ['organization','site','area','line'];
export const place = item => placeKeys.map(key => item?.[key]).filter(Boolean).join(' / ');
export const assetLabel = item => [item.code, item.name, place(item)].filter(Boolean).join(' · ');
export const assetKey = item => JSON.stringify([item.organization, item.site, item.code].map(norm));
export const modelKey = item => JSON.stringify([item.categoryCode, item.manufacturer, item.model].map(norm));
export const matchesText = (text, term) => !term || norm(term).split(' ').every(piece => norm(text).includes(piece));
export const searchText = item => [assetLabel(item), item.category, item.categoryCode, item.subtype, item.serial, item.manufacturer, item.model,
  item.installation?.designation,item.installation?.variant,...(item.installation?.units||[]).flatMap(u=>[u.code,u.model,u.serial,...u.parts.flatMap(p=>[p.code,p.model,...p.points])])].join(' ');

export const specFields = {
  rpm: ['Нэрлэсэн эргэлт, RPM','Rated speed, RPM'],
  kw: ['Чадал, кВт','Power, kW'], volts: ['Хүчдэл, В','Voltage, V'],
  amps: ['Гүйдэл, А','Current, A'], hz: ['Давтамж, Гц','Frequency, Hz'],
  poles: ['Туйлын тоо','Poles'], flow: ['Зарцуулалт, м³/ц','Flow, m³/h'],
  head: ['Түрэлт, м','Head, m'], blades: ['Далбааны тоо','Blades'],
  diameter: ['Диаметр, мм','Diameter, mm'], pressure: ['Даралт, бар','Pressure, bar'],
  ratio: ['Дамжуулгын харьцаа','Gear ratio'], teeth: ['Хөтлөгчийн шүд','Driving gear teeth'],
  shafts: ['Голын тоо','Shafts'], kva: ['Чадал, кВА','Power, kVA'],
  cylinders: ['Цилиндрийн тоо','Cylinders'], strokes: ['Такт','Strokes'],
  speed: ['Хурд, м/с','Speed, m/s'], capacity: ['Бүтээмж, т/ц','Capacity, t/h'],
  load: ['Даац, т','Payload, t'],
};
const integerFields = ['poles','blades','teeth','shafts','cylinders','strokes'];
export const specKeys = type => ['rpm', ...(type?.fields ?? [])];
export const validSpec = (key, value) => Number.isFinite(value) && value > 0 &&
  (!integerFields.includes(key) || Number.isSafeInteger(value)) &&
  (key !== 'strokes' || [2,4].includes(value)) && (key !== 'poles' || value % 2 === 0);

export const types = [
  ['MOT','Цахилгаан хөдөлгүүр','Electric motor','kw volts amps hz poles','Асинхрон|Синхрон|Тогтмол гүйдлийн','Induction|Synchronous|DC'],
  ['PMP','Насос','Pump','kw flow head blades','Төвөөс зугтах|Поршент|Шламын','Centrifugal|Piston|Slurry'],
  ['FAN','Сэнс','Fan','kw blades diameter','Тэнхлэгийн|Төвөөс зугтах','Axial|Centrifugal'],
  ['CMP','Компрессор','Compressor','kw pressure flow','Шурагт|Поршент|Төвөөс зугтах','Screw|Piston|Centrifugal'],
  ['GRB','Редуктор','Gearbox','kw ratio teeth shafts','Цилиндр|Планетар|Конус','Cylindrical|Planetary|Bevel'],
  ['GEN','Генератор','Generator','kva volts hz poles','Дизель|Синхрон','Diesel|Synchronous'],
  ['ENG','Дотоод шаталтын хөдөлгүүр','Engine','kw cylinders strokes','Дизель|Бензин','Diesel|Petrol'],
  ['TRB','Турбин','Turbine','kw blades','Уурын|Усан|Хийн','Steam|Hydraulic|Gas'],
  ['CNV','Конвейер','Conveyor','kw speed diameter','Туузан|Гинжин','Belt|Chain'],
  ['CRS','Бутлуур','Crusher','kw capacity','Хацарт|Конусан|Алхан','Jaw|Cone|Hammer'],
  ['MIL','Тээрэм','Mill','kw diameter capacity','Бөмбөлөгт|SAG|Савхат','Ball|SAG|Rod'],
  ['SCR','Шигшүүр','Screen','kw hz capacity','Доргиурт|Эргэлтэт','Vibrating|Rotary'],
  ['HPU','Гидравлик төхөөрөмж','Hydraulics','kw pressure flow','Насос|Гидромотор','Pump|Hydraulic motor'],
  ['VEH','Хөдөлгөөнт техник','Mobile equipment','kw load','Автосамосвал|Экскаватор|Ачигч','Haul truck|Excavator|Loader'],
  ['BRG','Холхивчны зангилаа','Bearing assembly','diameter','Өнхрөх|Гулсах','Rolling|Plain'],
  ['OTH','Бусад','Other','kw','',''],
].map(([id, mn, en, keys, a, b]) => ({ id, mn, en, fields:keys.split(' '), subtypes:[a,b] }));

export function lookupType(input, available = types) {
  const key = norm(input);
  return key && available.find(t => [t.id,t.mn,t.en].some(name => norm(name) === key));
}
export function typeFor(item, available = types) {
  return lookupType(item.categoryCode, available)?.id === 'OTH'
    ? lookupType(item.category, available) ?? lookupType('OTH', available)
    : lookupType(item.categoryCode, available) || lookupType(item.category, available)
      || (item.categoryCode === 'stationary_pump_compressor' ? types[1] : null);
}
export function suggestCode(items, draft) {
  const used = new Set(items.filter(a => norm(a.organization) === norm(draft.organization) && norm(a.site) === norm(draft.site)).map(a => norm(a.code)));
  const prefix = draft.categoryCode || 'EQ';
  for (let i = 1; ; i++) {
    const code = prefix + '-' + String(i).padStart(3,'0');
    if (!used.has(norm(code))) return code;
  }
}

export const axes = ['Horizontal','Vertical','Axial','Radial','X','Y','Z'];
export const axisMn = ['Хэвтээ','Босоо','Тэнхлэгийн','Радиал','X','Y','Z'];
export function pointTemplate(id, en = false) {
  const position = (code,mn,name,shaft) => [code,en ? name : mn,shaft];
  let pairs;
  if (['MOT','PMP','GEN','FAN','CMP','TRB','HPU'].includes(id)) {
    pairs = [position('DE','Хөтлөгч тал','Drive end','S1'), position('NDE','Хөтлөгчийн эсрэг тал','Non-drive end','S1')];
  } else if (id === 'GRB') {
    pairs = [position('IN','Оролтын гол','Input shaft','S1'),position('OUT','Гаралтын гол','Output shaft','S2')];
  } else if (['CNV','CRS','MIL','SCR'].includes(id)) {
    pairs = [position('A','А тал','Side A','S1'),position('B','Б тал','Side B','S1')];
  } else if (id === 'BRG') {
    pairs = [position('BRG','Холхивч','Bearing','S1')];
  } else return [];
  return pairs.flatMap(([end,label,shaftName]) => axes.slice(0,3).map((axis,i) => ({
    code: end+'-'+axis[0], name: label+' · '+(en ? axis : axisMn[i]), shaftName, axis,
  })));
}
export function pointDefaults(points) {
  return points.map(({code,name,axis,shaftName,bearingId,bearingName}) =>
    ({code,name,axis,shaftName,...(bearingId ? {bearingId,bearingName} : {})}));
}
// Existing equipment can supply reusable defaults without backfilling or altering its history.
export function catalogueFor(assets, models, available, examples = []) {
  const byKey = new Map();
  for (const item of assets) {
    const type = typeFor(item,available);
    if (!type || !item.manufacturer || !item.model) continue;
    const entry = { id:'asset:'+item.id, assetId:item.id, categoryCode:type.id, manufacturer:item.manufacturer,
      model:item.model, subtype:item.subtype || '', specs:item.specs ?? {}, sample:examples.includes(item.id) };
    const key = modelKey(entry);
    const other = byKey.get(key);
    if (other) other.multiple = true;
    else byKey.set(key,entry);
  }
  for (const model of models) byKey.set(modelKey(model),model);
  return [...byKey.values()].sort((a,b) => a.manufacturer.localeCompare(b.manufacturer) || a.model.localeCompare(b.model,undefined,{numeric:true}));
}
