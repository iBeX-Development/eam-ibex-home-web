import { operatingModeKey } from './migration-format.js';
import { calibrationApplies } from './calibration.js';

export const assessmentStates = {
  not_assessed: ['Үнэлж дуусаагүй', 'Not assessed'],
  out_of_scope: ['Хамрахгүй', 'Out of scope'],
  meets: ['Хангасан', 'Meets'],
  fails: ['Хангаагүй', 'Does not meet'],
};
export const metricNames = {
  acceleration: ['Хурдатгал', 'Acceleration'],
  velocity: ['Хурд', 'Velocity'],
  displacement: ['Шилжилт', 'Displacement'],
};
const normalize = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const same = (a, b) => !!normalize(a) && normalize(a) === normalize(b);
const filled = value => typeof value === 'string' && Boolean(value.trim());
const validHz = value => Number.isFinite(value) && value >= 0;
export const isConformance = outcome => outcome === 'meets' || outcome === 'fails';

function baseScope(value) {
  if (!value || typeof value !== 'object' || Object.values(value).every(field => field == null || field === '')) return null;
  const { equipment, point, axis, regime, quantity, unit, startHz, endHz, limit } = value;
  if ([equipment, point, axis, regime, unit].some(field => !filled(field) || field.length > 160) ||
      !Object.hasOwn(metricNames, quantity) || !validHz(startHz) || !validHz(endHz) || startHz >= endHz || !validHz(limit)) {
    throw Object.assign(new Error('Хамрах хүрээний код, RMS нэгж, давтамжийн зурвас, дээд хязгаарыг бүрэн бөглөнө үү. / Complete the applicability codes, RMS unit, frequency band and upper limit.'),
      { code: 'STANDARD_SCOPE_INVALID', status: 422 });
  }
  return { equipment: equipment.trim(), point: point.trim(), axis: axis.trim(), regime: regime.trim(), quantity,
    unit: unit.trim(), startHz, endHz, limit };
}

// Frozen compatibility path for previously signed snapshots only.
export function historicalEvidence(reference, entries) {
  const scope = reference?.applicability;
  if (!scope) return [];
  return entries.filter(({ channel, row }) =>
    [channel.equipmentId, channel.equipmentCode, channel.equipmentCategory].some(code => same(scope.equipment, code)) &&
    [channel.pointId, channel.pointCode].some(code => same(scope.point, code)) &&
    same(scope.axis, channel.axis) && same(operatingModeKey(scope.regime), operatingModeKey(channel.operatingMode)) &&
    same(scope.quantity, channel.quantity) && same(scope.unit, channel.unit) && same(scope.unit, row.unit) &&
    calibrationApplies(channel.calibration, channel.pointId, channel.sensorId, channel.measuredAt) &&
    same(channel.calibration.unit, channel.unit) && !channel.synthetic && !channel.flags?.some(flag =>
      ['REFERENCE_ONLY', 'IOT_QUALITY', 'CONSTANT_SIGNAL', 'POSSIBLE_CLIPPING', 'SENSOR_RANGE_EXCEEDED', 'SENSOR_RANGE_BOUNDARY'].includes(flag.code) &&
      (flag.channelRef == null || Number(flag.channelRef) === channel.sourceColumn)) &&
    ['psd', 'imported_psd'].includes(row.method) && row.kind === 'band' &&
    row.startHz === scope.startHz && row.endHz === scope.endHz && validHz(row.value));
}

export const rmsUnits = { acceleration: 'm/s²', velocity: 'mm/s', displacement: 'µm' };
export const scopeIssue = (mn, en, code='STANDARD_SCOPE_INVALID') =>
  Object.assign(new Error(mn+' / '+en),{ code, status:422 });
export const loadNumber = text => {
  const match = /^(\d+(?:[.,]\d+)?)\s*%$/.exec(String(text ?? '').trim());
  return match ? Number(match[1].replace(',','.')) : null;
};
export function assessmentScope(value) {
  const s = baseScope(value);
  if (!s) return null;
  if (!same(rmsUnits[s.quantity],s.unit) || same(s.regime,'V47')) {
    throw scopeIssue('Хэмжигдэхүүн, нэгж, горимыг шалгана уу.','Check quantity, unit and operating mode.');
  }
  const {equipmentId, pointId, rpmMode, loadMode, rpmMin, rpmMax, loadMin, loadMax, loadCondition} = value;
  const rangeOK = (a,b) => validHz(a) && validHz(b) && b >= a;
  if (![equipmentId,pointId].every(x=>filled(x) && x.length<=160) ||
      !['all','range'].includes(rpmMode) || !['all','range','exact'].includes(loadMode) ||
      (rpmMode==='range' && !rangeOK(rpmMin,rpmMax)) ||
      (loadMode==='range' && !rangeOK(loadMin,loadMax)) ||
      (loadMode==='exact' && (!filled(loadCondition) || loadCondition.length>160))) {
    throw scopeIssue('Төхөөрөмж, цэг, RPM болон ачааллын нөхцөлийг бүрэн сонгоно уу.',
      'Select a specific asset, point, speed and load conditions.');
  }
  return { ...s, schema:2, equipmentId, pointId, unit:rmsUnits[s.quantity],
    equipmentLocation:String(value.equipmentLocation ?? ''), rpmMode, loadMode,
    ...(rpmMode==='range'?{rpmMin,rpmMax}:{}), ...(loadMode==='range'?{loadMin,loadMax}:{}),
    ...(loadMode==='exact'?{loadCondition:loadCondition.trim()}:{}) };
}

export function ruleKey(r) {
  const a=r.applicability;
  return JSON.stringify(a ? ['rms2',normalize(r.code),normalize(r.clause),a.equipmentId,a.pointId,
    normalize(a.equipmentLocation),normalize(a.axis),normalize(operatingModeKey(a.regime)),a.quantity,a.unit,a.startHz,a.endHz,
    a.rpmMode,a.rpmMin,a.rpmMax,a.loadMode,a.loadMin,a.loadMax,normalize(a.loadCondition)] :
    ['ref2',...[r.code,r.edition,r.clause,r.equipment,r.metric,r.unit,r.regime,r.band].map(normalize)]);
}

// A replacement is deliberate. A second edition or partially overlapping range cannot silently take precedence.
export function overlaps(r,t) {
  const a=r.applicability, b=t.applicability;
  if (!a || !b) return r.key===t.key;
  if (a.schema!==2 || b.schema!==2 || !same(r.code,t.code) || !same(r.clause,t.clause)) return false;
  if (a.equipmentId!==b.equipmentId || a.pointId!==b.pointId || !same(a.axis,b.axis)
    || !same(operatingModeKey(a.regime),operatingModeKey(b.regime)) || a.quantity!==b.quantity ||
    a.startHz!==b.startHz || a.endHz!==b.endHz) return false;
  if (a.rpmMax<b.rpmMin || b.rpmMax<a.rpmMin || a.loadMax<b.loadMin || b.loadMax<a.loadMin) return false;
  if (a.loadMode==='exact' && b.loadMode==='exact') return same(a.loadCondition,b.loadCondition);
  if ([a.loadMode,b.loadMode].includes('exact') && [a.loadMode,b.loadMode].includes('range')) {
    const v=loadNumber(a.loadCondition ?? b.loadCondition), range=a.loadMode==='range'?a:b;
    return v!=null && v>=range.loadMin && v<=range.loadMax;
  }
  return true;
}

export function validPeriod(r, at=new Date().toISOString()) {
  const day=at.slice(0,10);
  return (!r.validFrom || day>=r.validFrom) && (!r.validThrough || day<=r.validThrough);
}
export function validatePeriod(r) {
  const valid=d=>!d || (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d));
  if (!valid(r.validFrom)||!valid(r.validThrough)||(r.validFrom&&r.validThrough&&r.validFrom>r.validThrough))
    throw scopeIssue('Хүчинтэй хугацааны эхлэл, төгсгөлийг шалгана уу.','Check the rule validity dates.');
}
export const issueLabels={
  invalid:['Зурвасын RMS утга, нэгж эсвэл эх шинжилгээ зөрсөн.','A band RMS value, unit or source analysis is invalid.'],
  period:['Дүрэм үнэлгээний өдөр хүчинтэй биш байна.','Rule is not valid on the assessment date.'],
  method:['Энэ зурваст PSD аргаар RMS тооцно уу. FFT оргилыг ашиглахгүй.','Compute RMS from PSD in this band. FFT peaks are ineligible.'],
  range:['Шаардсан зурвас дээжлэлтийн боломжит хүрээнээс хэтэрсэн.','Required band exceeds the available frequency range.'],
  inactive:['Идэвхтэй дүрэм алга.','No active rule.'],
  legacy:['Хуучин дүрмийг төхөөрөмж, цэгээр дахин батална уу.','Reissue the old rule for a specific asset and point.'],
  asset:['Төхөөрөмж, байршил эсвэл цэг таарахгүй.','Asset, site or point differs.'],
  direction:['Сувгийн чиглэл таарахгүй.','Channel direction differs.'],
  mode:['Ажиллах горим таарахгүй.','Operating mode differs.'],
  speed:['Хэмжсэн RPM байхгүй эсвэл хүрээнээс гадуур.','Measured RPM is missing or outside the range.'],
  load:['Ачаалал байхгүй эсвэл тохирохгүй. Хувийг 75% гэж бичнэ.','Load is missing or outside scope. Enter a percentage as 75%.'],
  unit:['Хэмжигдэхүүн эсвэл нэгж зөрсөн.','Quantity or unit differs.'],
  calibration:['Хэмжсэн үеийн хүчинтэй калибровк олдсонгүй.','No applicable calibration at measurement time.'],
  origin:['Туршилтын эсвэл чанарын асуудалтай дохио.','Research, synthetic or flagged signal.'],
  band:['Шаардлагатай PSD зурвасын RMS тооцоогүй.','Required PSD band RMS is missing.'],
  unreviewed:['Энэ зурвасын бүх утгыг шинжээч хянаагүй.','Review all results for this band.'],
  conflict:['Ижил нөхцөлтэй дүрэм давхцаж байна.','Overlapping rules need resolution.'],
};
export function channelIssue(ref,c,at) {
  const a=ref?.applicability;
  if (ref?.status!=='active'||!a) return 'inactive';
  if (a.schema!==2 || !ref.approval?.reviewer || ref.approval.reviewer===ref.createdById) return 'legacy';
  if (!c || !a.equipmentId || !a.pointId || c.equipmentId!==a.equipmentId || c.pointId!==a.pointId ||
      !same(a.equipment,c.equipmentCode) || !same(a.point,c.pointCode) ||
      normalize(c.equipmentLocation)!==normalize(a.equipmentLocation)) return 'asset';
  if (!validPeriod(ref,at)) return 'period';
  if (!same(a.axis,c.axis)) return 'direction';
  if (!same(operatingModeKey(a.regime),operatingModeKey(c.operatingMode))) return 'mode';
  if (c.synthetic || c.sourceDataset || c.flags?.some(f =>
      ['REFERENCE_ONLY','IOT_QUALITY','CONSTANT_SIGNAL','POSSIBLE_CLIPPING','SENSOR_RANGE_EXCEEDED','SENSOR_RANGE_BOUNDARY'].includes(f.code)
      && (f.channelRef == null || Number(f.channelRef)===c.sourceColumn))) return 'origin';
  if (a.quantity!==c.quantity || !same(rmsUnits[c.quantity],c.unit) || !same(a.unit,c.unit)) return 'unit';
  if (!calibrationApplies(c.calibration,c.pointId,c.sensorId,c.measuredAt) || !same(c.calibration.unit,c.unit)) return 'calibration';
  if (a.rpmMode!=='all' && !(a.rpmMode==='range' && validHz(c.measuredRpm) && c.measuredRpm>=a.rpmMin && c.measuredRpm<=a.rpmMax)) return 'speed';
  const pct=loadNumber(c.loadCondition);
  if (a.loadMode!=='all' && !(a.loadMode==='range' && pct!=null && pct>=a.loadMin && pct<=a.loadMax)
      && !(a.loadMode==='exact' && same(a.loadCondition,c.loadCondition))) return 'load';
  return null;
}
export function applicableEvidence(reference, entries,at) {
  const a=reference?.applicability;
  return entries.filter(({channel,row,run})=> !channelIssue(reference,channel,at)
    && row?.channelId===channel.id && (!run||!row.analysisId||row.analysisId===run.id)
    && ['psd','imported_psd'].includes(row.method) && row.kind==='band' && same(a.unit,row.unit)
    && row.startHz===a.startHz && row.endHz===a.endHz && validHz(row.value));
}

// One row per channel and applicable clause. No selection of a convenient subset of a band.
export function assessmentPlan(runs,refs,reviewedIds,at=new Date().toISOString()) {
  const approved=new Set(reviewedIds);
  const lines=[];
  for (const run of runs) for (const channel of run.channels) {
    const matching=refs.filter(ref=>!channelIssue(ref,channel,at));
    if (!matching.length) {
      const near=refs.map(r=>channelIssue(r,channel,at)).filter(Boolean);
      const priority=['origin','calibration','unit','load','speed','mode','direction','period','asset','legacy'];
      lines.push({run,channel,issue:priority.find(i=>near.includes(i))||'inactive'});
    }
    for (const ref of matching) {
      const rows=applicableEvidence(ref,run.evidence.filter(r=>r.channelId===channel.id).map(row=>({run,channel,row})),at).map(x=>x.row);
      const a=ref.applicability;
      const entries=run.evidence.filter(r=>r.channelId===channel.id);
      const psd=r=>['psd','imported_psd'].includes(r.method);
      const inBand=r=>r.kind==='band' && r.startHz===a.startHz && r.endHz===a.endHz;
      const wrongMethod=entries.some(r=>inBand(r)&&!psd(r)) || (entries.length>0&&!entries.some(psd));
      const malformed=entries.filter(r=>inBand(r)&&psd(r)).length!==rows.length ||
        rows.some(r=>!r.id) || new Set(rows.map(r=>r.id)).size!==rows.length;
      const beyond=channel.sampleRate>0 && a.endHz>channel.sampleRate/2;
      const issue=matching.some(other=>other.id!==ref.id && overlaps(other,ref)) ? 'conflict' :
        beyond?'range':malformed?'invalid':!rows.length?(wrongMethod?'method':'band'):rows.some(row=>!approved.has(row.id))?'unreviewed':null;
      lines.push({run,channel,ref,rows,issue,outcome:issue?'not_assessed':rows.some(row=>row.value>ref.applicability.limit)?'fails':'meets'});
    }
  }
  const complete=!!lines.length && runs.every(r=>r.channels.length>0) && lines.every(item=>!item.issue);
  return { lines,complete,outcome:complete?(lines.some(x=>x.outcome==='fails')?'fails':'meets'):'not_assessed' };
}
