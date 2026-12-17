import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configureWorkspace, list, get, write } from '../src/preview/store.js';
import { browserApi as api } from '../src/preview/api.js';
import { equipmentTemplate, readEquipmentFile, assessEquipment } from '../src/preview/equipment-import.js';
import { createBackup, restoreBackup } from '../src/preview/backup.js';
import { workbook } from '../src/preview/export.js';
import { openTable } from '../src/preview/import-tables.js';
import { pointTemplate, pointDefaults, suggestCode, types, typeFor } from '../src/preview/equipment.js';

const profile={workspaceId:'b'.repeat(64),owner:false,name:'Test admin',role:'admin',roles:['admin','operator','analyst']};
configureWorkspace(profile);
const post=(url,body)=>api(url,{method:'POST',body});
const input={organization:'Org 1',site:'Plant 1',area:'Workshop 3',code:'M-101',name:'M1',categoryCode:'MOT',
  manufacturer:'Fixture',model:'A123',specs:{kw:75,rpm:1450,poles:4},points:pointTemplate('MOT')};

test('upgrading a v9 workspace retains existing equipment and indexes old measurement points without rewriting them',async()=>{
  const old={id:'old',code:'M-001',name:'Existing',category:'Цахилгаан хөдөлгүүр',categoryCode:'other'};
  const pt={id:'old-pt',code:'DE',equipmentId:'old'};
  await new Promise((resolve,reject)=>{
    const req=indexedDB.open('ibex-workspace-'+profile.workspaceId,9);
    req.onupgradeneeded=()=>{
      for(const [name,row] of [['equipment',old],['points',pt]])req.result.createObjectStore(name,{keyPath:'id'}).put(row);
    };
    req.onsuccess=()=>{req.result.close();resolve();};req.onerror=()=>reject(req.error);
  });
  const dir=await api('/equipment-directory');
  assert.equal(typeFor(dir.items.find(a=>a.id===old.id),dir.types).id,'MOT');
  assert.deepEqual(await api('/equipment/old/detail'),old);
  assert.deepEqual((await api('/equipment/old/options')).items,[pt]);
  assert.equal(dir.models.filter(m=>m.sample).length,2);
});

test('registration creates 6 points with independent identities, scoped codes, no sensor copying, and consistent categories',async()=>{
  const a=await post('/equipment',{...input,serial:'AA-001',saveAsModel:true});
  const points=(await api('/equipment/'+a.id+'/options')).items;
  assert.equal(a.categoryCode,'MOT');
  assert.equal(points.length,6);
  assert.ok(points.every(p=>p.equipmentId===a.id && p.sensorLabel==='' && p.shaftId===a.id+'/s1'));
  assert.deepEqual(new Set(points.map(p=>p.code)),new Set(['DE-H','DE-V','DE-A','NDE-H','NDE-V','NDE-A']));
  await assert.rejects(post('/equipment',{...input,code:' m-101 ',site:' PLANT   1 '}),{code:'DUPLICATE_ASSET'});
  await assert.rejects(post('/equipment',{...input,code:'OTHER',serial:'aa-001'}),{code:'DUPLICATE_SERIAL'});
  const other=await post('/equipment',{...input,site:'Plant 2',points:pointDefaults(points.map(p=>({...p,sensorLabel:'S1'})))});
  const extra=(await api('/equipment/'+other.id+'/options')).items;
  assert.ok(extra.every(p=>!p.sensorLabel && !points.find(prev=>prev.id===p.id)));
  const m=await post('/equipment',{...input,code:'M-202',category:'Цахилгаан хөдөлгүүр',categoryCode:undefined,points:[]});
  assert.equal(m.categoryCode,'MOT');
  assert.equal(suggestCode([{...input,code:'MOT-001'}],input),'MOT-002');
  assert.equal(suggestCode([{...input,site:'Plant 2',code:'MOT-001'}],input),'MOT-001');
});

test('catalogue updates are revision checked and do not edit attached assets or change nominal RPM into measured RPM',async()=>{
  const model=(await list('equipmentModels')).find(m=>m.model===input.model);
  assert.equal(model.version,1);
  const saved=await post('/equipment',{...input,code:'REF',modelId:model.id,modelVersion:1});
  const updated=await post('/equipment-models',{...model,specs:{rpm:1480}});
  assert.equal(updated.version,2);
  assert.equal((await get('equipment',saved.id)).specs.rpm,1450);
  assert.equal(saved.rpm,undefined);
  await assert.rejects(post('/equipment-models',model),{code:'MODEL_CHANGED'});
  await assert.rejects(post('/equipment',{...input,code:'STALE',modelId:model.id,modelVersion:1}),{code:'MODEL_CHANGED'});
  await assert.rejects(post('/equipment',{...input,code:'BAD',specs:{poles:3}}),{code:'INVALID_EQUIPMENT_SPEC'});
});

test('location transfer is collision checked, historic rows and point IDs are stable',async()=>{
  const asset=(await list('equipment')).find(x=>x.serial==='AA-001');
  const url='/equipment/'+asset.id;
  const points=(await api(url+'/options')).items;
  const session={id:'history',pointId:points[0].id,equipmentId:asset.id,name:'Past session'};
  await write([['sessions',session]]);
  await assert.rejects(post(url+'/location',{...input,site:'Plant 2',version:0}),{code:'DUPLICATE_ASSET'});
  const moved=await post(url+'/location',{...input,site:'Plant 3',version:0});
  assert.equal(moved.id,asset.id);
  assert.equal(moved.locations[0].site,'Plant 1');
  assert.deepEqual((await api(url+'/options')).items,points);
  assert.deepEqual(await get('sessions',session.id),session);
  await assert.rejects(post(url+'/location',{...input,version:0}),{code:'ASSET_CHANGED'});
});

test('CSV import skips repeated and invalid codes, fills approved model data and refuses a stale batch atomically',async()=>{
  const dir=await api('/equipment-directory');
  const file=new File([['Объект,Төхөөрөмжийн код,Нэр,Ангилал,Үйлдвэрлэгч,Загвар,kw',
    'A,Q001,Motor,MOT,Fixture,A123,40','A,q001,Motor,MOT,Fixture,A123,40','A,Q002,Motor,BAD,,,25',
    'B,Q001,Motor,Цахилгаан хөдөлгүүр,,,45','A,Q003,Fan,FAN,,,0'].join('\n')],'fixture.csv');
  const {entries}=await readEquipmentFile(file);
  const checked=assessEquipment(entries,dir,true,false);
  assert.deepEqual(checked.filter(r=>r.issue).map(r=>r.row),[3,4,6]);
  assert.equal(checked[0].asset.specs.rpm,1480);
  assert.equal(checked[0].asset.specs.kw,40);
  assert.equal(checked[0].asset.points.length,6);
  const manual=assessEquipment(entries,dir,false,false);
  assert.equal(manual[0].asset.points.length,0);
  assert.equal(manual[0].asset.specs.rpm,undefined);
  const rows=checked.filter(r=>r.asset).map(r=>r.asset);
  const inserted=await post('/equipment-batch',{rows});
  assert.equal(inserted.length,2);
  const n=(await list('points')).length;
  await assert.rejects(post('/equipment-batch',{rows:[{...input,code:'No orphan'},...rows]}),{code:'DUPLICATE_ASSET'});
  assert.equal((await list('points')).length,n);
  assert.equal((await list('equipment')).some(a=>a.code==='No orphan'),false);
  assert.equal(assessEquipment(entries,await api('/equipment-directory'),true,false).filter(r=>r.asset).length,0);
});

test('Mongolian and English Excel templates accept entered rows on the equipment sheet only',async()=>{
  for(const en of [true,false]){
    const file=new File([await equipmentTemplate(types,en)],'template.xlsx');
    const table=await openTable(file);
    const header=table.rows('Equipment').next().value.fields;
    assert.equal(header[4],en?'Code':'Төхөөрөмжийн код');
    const example=Array.from(table.rows('Example'))[1].fields;
    const filled=await workbook([{name:'Equipment',rows:[header,example]},{name:'Example',rows:[header,example]}]);
    const result=await readEquipmentFile(new File([filled],'filled.xlsx'));
    assert.equal(result.entries.length,1);
    const checked=assessEquipment(result.entries,await api('/equipment-directory'),true,en);
    assert.equal(checked[0].asset.specs.kw,75);
    assert.equal(checked[0].asset.specs.rpm,1450);
  }
});

test('large selectors include every equipment and point, even after the first 50 or 100',async()=>{
  const rows=Array.from({length:235},(_,i)=>({...input,code:'MANY-'+i,points:[]}));
  rows[0].points=Array.from({length:124},(_,i)=>({...input.points[0],code:'P'+i}));
  const created=await post('/equipment-batch',{rows});
  const options=(await api('/equipment?options=1')).items;
  assert.ok(created.every(a=>options.find(row=>row.id===a.id)));
  const path='/equipment/'+created[0].id;
  assert.equal((await api(path+'/points')).items.length,50);
  assert.equal((await api(path+'/options')).items.length,124);
  await assert.rejects(post(path+'/points',{...input.points[0],code:'p123'}),{code:'DUPLICATE_POINT'});
});

test('custom categories, model catalogue and points survive backup comparison; mutations require admin',async()=>{
  const type=await post('/equipment-types',{id:'qa',mn:'Тестийн төрөл',fields:['kw','blades']});
  assert.equal(type.id,'QA');
  await post('/equipment',{site:'A',name:'Example',code:'EX',categoryCode:'QA',specs:{blades:2}});
  await assert.rejects(post('/equipment-types',{id:'QA',mn:'Туршилт'}),{code:'TYPE_EXISTS'});
  const backup=await createBackup();
  const result=await restoreBackup(backup);
  assert.equal(result.newRows,0);
  assert.equal(result.conflicts.length,0);
  configureWorkspace({...profile,role:'operator',roles:['operator']});
  for(const endpoint of ['equipment','equipment-models','equipment-types','equipment-batch','equipment/old/location'])
    await assert.rejects(post('/'+endpoint,input),e=>e.status===403);
});
