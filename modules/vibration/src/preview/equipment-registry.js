import { prepareInstallation } from './mining/assembly.js';
import { list, get, listIndexed, write, update, auditEntry, workspaceActor } from './store.js';
import { catalogueKey, hasMiningModel, withMiningModels } from './mining/catalogue.js';
import { catalog, points as samplePoints } from '../measurement-points.js';
import { assetKey, axes, catalogueFor, clean, lookupType, modelKey, norm, placeKeys, specFields,
  specKeys, types, validSpec } from './equipment.js';

function reject(code, mn, en) {
  throw Object.assign(new Error(mn+' / '+en), { code, status:422 });
}
function field(input, max=100, required=false) {
  const value = clean(input);
  if ((!value && required) || value.length>max || /[\u0000-\u001f]/.test(value)) {
    reject('FIELD_REQUIRED','Талбарын утга эсвэл уртыг шалгана уу.','Check required fields and their lengths.');
  }
  return value;
}
const stamp = () => ({ createdAt:new Date().toISOString(), createdBy:workspaceActor().actorId });
export const equipmentTypes = async () => [...types,...await list('equipmentTypes')];
export async function equipmentDirectory() {
  const [rows, models, available] = await Promise.all([list('equipment'),list('equipmentModels'),equipmentTypes()]);
  const items = [...catalog, ...rows];
  return { items, types:available, models:catalogueFor(items,await withMiningModels(models),available,catalog.map(a=>a.id)) };
}
export async function equipmentPoints(id) {
  return [...samplePoints.filter(p=>p.equipmentId===id), ...await listIndexed('points','byEquipment',id)]
    .sort((a,b)=>a.code.localeCompare(b.code,undefined,{numeric:true}));
}

export async function createType(body) {
  const id = field(body.id,12,true).toUpperCase();
  const mn = field(body.mn,80,true);
  const en = field(body.en,80) || mn;
  if (!/^[A-Z][A-Z0-9_-]{1,11}$/.test(id)) reject('TYPE_CODE','Кодод 2–12 латин үсэг, тоо, - эсвэл _ ашиглана уу.','Use a 2–12 character code starting with a Latin letter.');
  const available = await equipmentTypes();
  if ([id,mn,en].some(value=>lookupType(value,available))) reject('TYPE_EXISTS','Ангиллын нэр эсвэл код бүртгэлтэй байна.','Category name or code already in use.');
  const fields = Object.keys(specFields).filter(k=>k!=='rpm' && body.fields?.includes(k));
  const type = { id,mn,en,fields,subtypes:['',''],...stamp() };
  await write([['equipmentTypes', type],auditEntry('equipment.type.create',id)]);
  return type;
}

function validateSpecs(input,type) {
  const specs = {};
  for (const key of specKeys(type)) {
    if (!clean(input?.[key])) continue;
    const value = Number(input[key]);
    if (!validSpec(key,value)) reject('INVALID_EQUIPMENT_SPEC',specFields[key][0]+' утгыг шалгана уу.','Check '+specFields[key][1]+'.');
    specs[key]=value;
  }
  return specs;
}
export function preparePoint(row) {
  const axis = field(row.axis,40,true);
  if (!axes.includes(axis)) reject('INVALID_DIRECTION','Хэмжилтийн чиглэлийг шалгана уу.','Invalid measurement direction.');
  return { code:field(row.code,40,true), name: field(row.name,120,true), shaftName:field(row.shaftName,100,true),
    axis, ...(row.bearingId ? {bearingId:field(row.bearingId,150,true),bearingName:field(row.bearingName,220,true)} : {}) };
}
function pointRows(rows = []) {
  if (!Array.isArray(rows) || rows.length>1000) reject('POINT_LIMIT','Нэг удаад 1,000 хүртэл цэг сонгоно уу.','Select up to 1,000 points at a time.');
  const keys = new Set();
  return rows.map(row=>{
    const point = preparePoint(row);
    if (keys.has(norm(point.code))) reject('DUPLICATE_POINT','Хэмжилтийн цэгийн код давхардсан.','Duplicate measurement point code.');
    keys.add(norm(point.code));
    return point;
  });
}
function properties(body,available,model=false) {
  const type = lookupType(body.categoryCode || body.category,available);
  if (!type && (body.categoryCode || !body.category || model)) reject('TYPE_REQUIRED','Бүртгэлтэй ангилал сонгоно уу.','Choose a registered category.');
  return { categoryCode:type?.id || 'OTH', category:type?.mn || field(body.category,100,true),
    manufacturer:field(body.manufacturer,100,model), model:field(body.model,100,model),
    subtype:field(body.subtype), specs:validateSpecs(body.specs,type) };
}
export async function saveModel(body) {
  const values=properties(body,await equipmentTypes(),true);
  const models=await list('equipmentModels');
  const previous=models.find(row=>row.id===body.id);
  if (body.id && (!previous || previous.version!==body.version)) reject('MODEL_CHANGED','Каталогоо шинэчлээд дахин сонгоно уу.','Reload the catalogue and select the model again.');
  const key=modelKey(values);
  if (models.some(m=>m.id!==previous?.id && modelKey(m)===key) ||
      ((!previous || modelKey(previous)!==key) && await hasMiningModel(key))) {
    reject('DUPLICATE_MODEL','Энэ загвар бүртгэлтэй байна. Каталогоос сонгоно уу.','This model is already in the catalogue.');
  }
  const row={ ...values, id:previous?.id ?? crypto.randomUUID(), version:(previous?.version ?? 0)+1,
    points:pointRows(body.points), source:field(body.source,180), ...stamp() };
  await write([['equipmentModels',row],auditEntry('equipment.model.save',row.id,row.version)]);
  return row;
}
export function prepareAsset(body, available) {
  const values = properties(body,available);
  const location = Object.fromEntries(placeKeys.map(k=>[k,field(body[k],100,k==='site' && body.site!==undefined)]));
  const points=pointRows(body.points);
  const installation=prepareInstallation(body.installation,points);
  return { ...values, ...location, code:field(body.code,40,true), name:field(body.name,120,true), serial:field(body.serial),
    points,...(installation?{installation}:{}), ...(body.modelId ? {modelId:field(body.modelId,120,true),modelVersion:body.modelVersion} : {}) };
}
function serialKey(item) {
  if (!item.serial) return;
  const [,maker,designation]=JSON.parse(catalogueKey(item));
  return JSON.stringify([norm(item.organization),maker,designation,norm(item.serial)]);
}
export function duplicateCheck(assets) {
  const codes = new Set(assets.map(assetKey));
  const serials = new Set(assets.map(serialKey).filter(Boolean));
  return item => {
    const code = assetKey(item), serial = serialKey(item);
    if (codes.has(code)) reject('DUPLICATE_ASSET','Энэ объектод төхөөрөмжийн код давхардсан.','Equipment code already exists at this site.');
    if (serial && serials.has(serial)) reject('DUPLICATE_SERIAL','Энэ загварын серийн дугаар бүртгэлтэй байна.','Serial number already registered for this model.');
    codes.add(code);
    if (serial) serials.add(serial);
  };
}
export async function registerAssets(rows, saveAsModel=false) {
  if (!Array.isArray(rows) || !rows.length || rows.length>2000) reject('BATCH_SIZE','1–2,000 мөр сонгоно уу.','Select 1–2,000 rows.');
  const {items,types:available,models}=await equipmentDirectory();
  const byId = new Map(models.map(m=>[m.id,m]));
  const check = duplicateCheck(items);
  const writes = [];
  const results = rows.map(input=>{
    const {points,...detail}=prepareAsset(input,available);
    check(detail);
    if (detail.modelId) {
      const source=byId.get(detail.modelId);
      if (!source || modelKey(source)!==modelKey(detail) || source.version!==detail.modelVersion) {
        reject('MODEL_CHANGED','Загвар өөрчлөгдсөн байна. Дахин сонгоно уу.','Model changed. Select it again.');
      }
    }
    const asset = {...detail,id:crypto.randomUUID(), ...stamp()};
    if(asset.installation){
      asset.installationVersion=1;
      asset.installation={...asset.installation,...stamp()};
    }
    if (saveAsModel && rows.length===1) {
      const values=properties(input,available,true);
      if (models.some(m=>!m.assetId && catalogueKey(m)===catalogueKey(values))) {
        reject('DUPLICATE_MODEL','Загвар бүртгэлтэй байна. Загвар хадгалах сонголтыг болиулна уу.','Model exists. Clear the save model option.');
      }
      const model={...values,id:crypto.randomUUID(),version:1,points,source:field(input.source,180),...stamp()};
      writes.push(['equipmentModels',model],auditEntry('equipment.model.save',model.id,1));
      asset.modelId=model.id;
      asset.modelVersion=1;
    }
    writes.push(['equipment',asset],auditEntry('equipment.create',asset.id));
    for(const p of points) {
      const point={...p,id:crypto.randomUUID(),equipmentId:asset.id,shaftId:asset.id+'/'+norm(p.shaftName),sensorLabel:''};
      writes.push(['points',point],auditEntry('point.create',point.id));
    }
    return asset;
  });
  // A single transaction keeps a failed batch from leaving orphaned points or models.
  await write(writes);
  return results;
}

export async function moveAsset(id,body) {
  const old=await get('equipment',id);
  if (!old || (old.locationVersion||0)!==body.version) reject('ASSET_CHANGED','Бүртгэлээ дахин нээнэ үү.','Reopen the equipment record.');
  const location=Object.fromEntries(placeKeys.map(k=>[k,field(body[k],100,k==='site')]));
  const previous=Object.fromEntries(placeKeys.map(k=>[k,old[k]??'']));
  const row={...old,...location,locationVersion:body.version+1,locations:[...(old.locations??[]),{...previous,...stamp()}]};
  duplicateCheck([...catalog,...await list('equipment')].filter(a=>a.id!==id))(row);
  return update('equipment',id,current=>{
    if((current.locationVersion||0)!==body.version)reject('ASSET_CHANGED','Бүртгэлээ дахин нээнэ үү.','Reopen the record.');
    Object.assign(current,location,{locations:row.locations,locationVersion:row.locationVersion});
  },auditEntry('equipment.move',id,row.locationVersion));
}

export async function saveInstallation(id,body){
  const points=await equipmentPoints(id);
  const installation=prepareInstallation(body.installation,points);
  const changed=()=>reject('ASSET_CHANGED','Төхөөрөмжийн бүртгэлээ дахин нээнэ үү.','Reopen the equipment record.');
  if(!Number.isSafeInteger(body.version)||body.version<0)changed();
  const saved=await update('equipment',id,current=>{
    if((current.installationVersion??0)!==body.version)changed();
    if(current.installation)current.installationHistory=[...(current.installationHistory||[]),
      {...current.installation,version:current.installationVersion}];
    current.installationVersion=body.version+1;
    current.installation=installation?{...installation,...stamp()}:null;
  },auditEntry('equipment.installation.save',id,body.version+1));
  if(!saved)changed();
  return saved;
}
