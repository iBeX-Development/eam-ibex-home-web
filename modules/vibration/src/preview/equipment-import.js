import {extension,openTable} from './import-tables.js';
import {clean,lookupType,modelKey,norm,pointTemplate,specFields,specKeys} from './equipment.js';
import {miningGroups,catalogueKey} from './mining/catalogue.js';
import {duplicateCheck,prepareAsset} from './equipment-registry.js';

const fields={
  organization:['Байгууллага','Organization'],site:['Объект','Site','Байршил','Location'],
  area:['Цех','Area','Хэсэг'],line:['Шугам','Line'],code:['Төхөөрөмжийн код','Code','Код','Equipment code'],
  name:['Нэр','Name','Төхөөрөмжийн нэр'],categoryCode:['Ангилал','Category','Ангиллын код','Category code'],
  subtype:['Дэд төрөл','Subtype'],manufacturer:['Үйлдвэрлэгч','Manufacturer','Brand'],model:['Загвар','Model'],
  serial:['Серийн дугаар','Serial','Serial number'],...specFields,
  year:['Үйлдвэрлэсэн он','Year built'],designation:['Пайзны загвар','Nameplate model'],
  variant:['Суурилуулсан хувилбар','Installed variant'],evidence:['Эх баримт','Verification source'],
};
const columns=Object.keys(fields);
const alias=new Map(columns.flatMap(k=>[k,...fields[k]].map(name=>[norm(name),k])));
const fail=(mn,en)=>{throw new Error(mn+' / '+en);};

export async function equipmentTemplate(types,en) {
  const {workbook}=await import('./export.js');
  const caption=key=>fields[key][en?1:0];
  return workbook([
    {name:'Equipment',rows:[columns.map(caption)]},
    {name:'Categories',rows:[['Code','Монгол','English',en?'Available specifications':'Техникийн үзүүлэлтүүд'],
      ...types.map(t=>[t.id,t.mn,t.en,specKeys(t).map(k=>caption(k)).join(' · ')])]},
    {name:'Mining',rows:[['Code','Монгол','English',en?'Equipment code for category':'Бүртгэлийн ангиллын код'],...miningGroups.map(g=>[g.id,g.mn,g.en,g.categoryCode])]},
    {name:'Example',rows:[columns.map(caption),['Example','Plant 1','Area 2','Line 3','M-101',en?'Motor 1':'Хөдөлгүүр 1','MOT','','Example','Demo','',1450,75]]}
  ]);
}

export async function readEquipmentFile(file) {
  if(!['xlsx','csv'].includes(extension(file.name)))fail('CSV эсвэл XLSX файл сонгоно уу.','Select a CSV or XLSX file.');
  const table=await openTable(file);
  const sheet=table.sheets.find(s=>!s.hidden && s.name==='Equipment')??table.sheets.find(s=>!s.hidden);
  const rows=table.rows(sheet?.name);
  const header=rows.next().value?.fields??[];
  const keys=Array.from(header,name=>alias.get(norm(name)));
  if(!['site','code','name','categoryCode'].every(k=>keys.includes(k)))fail('Объект, төхөөрөмжийн код, нэр, ангиллын багана шаардлагатай.','Site, code, name and category columns are required.');
  if(new Set(keys.filter(Boolean)).size!==keys.filter(Boolean).length)fail('Баганын нэр давхардсан байна.','Duplicate column name.');
  const entries=[];
  for(const {fields:values,row} of rows){
    if(!values.some(v=>clean(v)))continue;
    if(entries.length>=2000)fail('Нэг файлд 2,000 хүртэл мөр оруулна уу.','Import up to 2,000 rows per file.');
    const input=Object.fromEntries(keys.flatMap((k,i)=>k?[[k,clean(values[i])]]:[]));
    entries.push({row,input});
  }
  if(!entries.length)fail('Өгөгдөлтэй мөр олдсонгүй.','No data rows found.');
  return {entries, ignored:header.filter((v,i)=>clean(v)&&!keys[i]),sheet:sheet?.name};
}

export function assessEquipment(entries,dir,auto,en){
  const check=duplicateCheck(dir.items);
  // Match published and saved versions only. Equipment-derived suggestions are for manual selection.
  const models=new Map(dir.models.filter(m=>!m.assetId).map(m=>[modelKey(m),m]));
  return entries.map(({row,input})=>{
    try{
      // A workspace-defined type always wins if its code overlaps a mining group.
      const direct=lookupType(input.categoryCode,dir.types);
      const group=!direct&&lookupType(input.categoryCode,miningGroups);
      const type=direct||(group&&lookupType(group.categoryCode,dir.types));
      if(!type)fail('Ангиллын кодыг шалгана уу.','Unknown category code.');
      if(!clean(input.site)||!clean(input.code)||!clean(input.name))fail('Объект, код, нэрээ бөглөнө үү.','Site, code and name are required.');
      const source={...input,categoryCode:type.id};
      const matched=auto ? models.get(modelKey(source))??models.get(catalogueKey(source)) : undefined;
      const model=matched?.builtin && matched.mining.proposal ? undefined : matched;
      if(model&&modelKey(source)!==modelKey(model))source.model=model.model;
      if(group&&model?.mining&&model.mining.group!==group.id){
        fail('Загвар сонгосон ангилалтай таарахгүй байна.','The model does not match this mining category.');
      }
      const specs={...model?.specs};
      for(const key of Object.keys(specFields)){
        if(!clean(input[key])) continue;
        if(!specKeys(type).includes(key))fail('Ангилалд хамаарахгүй багана · '+specFields[key][0],'Unexpected field for category · '+specFields[key][1]);
        specs[key]=input[key];
      }
      const asset=prepareAsset({...source,specs,installation:{year:input.year,designation:input.designation,variant:input.variant,evidence:input.evidence},subtype:input.subtype||model?.subtype||(group?(en?group.en:group.mn):''),
        modelId:model?.id,modelVersion:model?.version,points:auto?(model?.points??pointTemplate(type.id,en)):[]},dir.types);
      check(asset);
      return {row,input,asset,check:!!(matched?.mining?.proposal||matched?.mining?.review?.action==='check'||matched?.mining?.review?.action==='variant')};
    }catch(error){return {row,input,issue:error.message,code:error.code};}
  });
}
