import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserApi as api } from '../src/preview/api.js';
import { configureWorkspace,list,write,get } from '../src/preview/store.js';
import { createBackup,restoreBackup } from '../src/preview/backup.js';
import { modelKey,matchesText,specKeys,typeFor } from '../src/preview/equipment.js';
import { prepareAsset } from '../src/preview/equipment-registry.js';
import { assessEquipment,readEquipmentFile } from '../src/preview/equipment-import.js';
import { miningGroups,modelSearchTerms,optionSpecs,withMiningModels } from '../src/preview/mining/catalogue.js';
import { miningEnglish } from '../src/preview/mining/labels.js';

const profile={workspaceId:'c'.repeat(64),name:'Test admin',role:'admin',roles:['admin','operator','analyst']};
configureWorkspace(profile);
const directory=()=>api('/equipment-directory');
const post=(route,body)=>api(route,{method:'POST',body});
const fromModel=m=>({site:'Mine',code:'T-1',name:'Truck',categoryCode:m.categoryCode,manufacturer:m.manufacturer,
  model:m.model,modelId:m.id,modelVersion:m.version,subtype:m.subtype,specs:m.specs,points:m.points});

test('v2 is available without importing or writing any catalogue/asset records',async()=>{
  const dir=await directory();
  const models=dir.models.filter(m=>m.builtin);
  assert.equal(models.length,615);
  assert.equal(new Set(models.map(m=>m.manufacturer)).size,34);
  assert.equal(new Set(models.map(m=>m.mining.sourceId)).size,69);
  assert.equal(new Set(models.map(m=>m.id)).size,615);
  assert.equal(new Set(models.map(modelKey)).size,615);
  assert.equal(models.filter(m=>Object.keys(m.specs).length).length,411);
  assert.equal(models.filter(m=>m.mining.options).length,49);
  assert.deepEqual(Object.fromEntries(miningGroups.map(g=>[g.id,models.filter(m=>m.mining.group===g.id).length])),
    {TRK:46,EXC:30,LDR:30,MOT:130,GEN:64,CRS:52,MIL:52,SCR:35,CNV:17,GRB:86,CMP:32,HPU:41});
  assert.equal(dir.models.filter(m=>m.sample).length,2);
  for(const m of models){
    assert.equal(new URL(m.mining.source.url).protocol,'https:');
    assert.ok(m.mining.locator&&m.mining.source.publisher);
    assert.deepEqual(prepareAsset(fromModel(m),dir.types).specs,m.specs);
    assert.deepEqual(m.points,[]);
    const fields=specKeys(typeFor(m,dir.types));
    for(const option of m.mining.options||[]){
      const values=optionSpecs(option);
      assert.ok(Object.keys(values).length>0);
      assert.ok(Object.keys(values).every(k=>fields.includes(k)));
      assert.deepEqual(prepareAsset({...fromModel(m),specs:values},dir.types).specs,values);
    }
    const words=[m.subtype,m.mining.notice,m.mining.locator,m.mining.source.title,
      ...[m.mining.reference||{},...m.mining.options||[]].flatMap(o=>Object.entries(o).flat())];
    for(const word of words)assert.doesNotMatch(String(miningEnglish(word)),/[а-яүө]/i);
  }
  assert.equal((await list('equipmentModels')).length,0);
  assert.equal((await list('equipment')).length,0);
  const truck=models.find(m=>m.model==='75131');
  assert.ok(matchesText(modelSearchTerms(truck),'белаз 75131'));
  assert.ok(matchesText(modelSearchTerms(truck),'haul truck'));
  truck.specs.kw=1;
  assert.equal((await directory()).models.find(m=>m.id===truck.id).specs.kw,1194);
});

test('selecting a configuration fills only linked values in registration units',async()=>{
  const {models}=await directory();
  const truck=models.find(m=>m.model==='75131');
  assert.deepEqual(truck.specs,{kw:1194});
  assert.deepEqual(truck.mining.options.map(optionSpecs),[{load:130},{load:136}]);
  const options=name=>models.find(m=>m.model===name).mining.options;
  assert.deepEqual(optionSpecs(options('GA 30+')[0]),{pressure:7.5,flow:357});
  assert.deepEqual(optionSpecs(options('DSD 145')[0]),{pressure:7.5,flow:840});
  assert.deepEqual(optionSpecs(options('ZE2108DE')[1]),{pressure:700,flow:0.0162});
  assert.deepEqual(optionSpecs(options('IsaMill M3000')[1]),{kw:1120});
  assert.deepEqual(optionSpecs({ 'Дээд даралт, бар':400,'Даацын хүрээ, т':'130–136'}),{});
});

test('versioned catalogue registration and manual values keep the source immutable',async()=>{
  const truck=(await directory()).models.find(m=>m.model==='75131');
  await assert.rejects(post('/equipment-models',truck),{code:'MODEL_CHANGED'});
  await assert.rejects(post('/equipment-models',{...truck,id:undefined,manufacturer:'  Belaz '}),{code:'DUPLICATE_MODEL'});
  await assert.rejects(post('/equipment',{...fromModel(truck),modelVersion:9}),{code:'MODEL_CHANGED'});
  const asset=await post('/equipment',{...fromModel(truck),specs:{kw:1194,load:136}});
  assert.equal(asset.modelId,truck.id);
  assert.equal(asset.specs.load,136);
  assert.equal(asset.mining,undefined);
  const manual=await post('/equipment',{site:'Mine',name:'Truck 2',code:'T-2',manufacturer:'BELAZ',model:'75131',categoryCode:'VEH',specs:{kw:1100}});
  assert.deepEqual(manual.specs,{kw:1100});
  assert.equal(manual.modelId,undefined);
  const fresh=(await directory()).models.filter(m=>modelKey(m)===modelKey(truck));
  assert.equal(fresh.length,1);
  assert.deepEqual(fresh[0].specs,{kw:1194});
  const checked=await restoreBackup(await createBackup());
  assert.equal(checked.newRows,0);
  assert.equal(checked.conflicts.length,0);
});

test('batch registration respects file values, handles every model and allows opting out',async()=>{
  const dir=await directory();
  const entries=dir.models.filter(m=>m.builtin).map((m,row)=>({row,input:{site:'Mine',code:'B'+row,
    name:m.model,manufacturer:m.manufacturer,model:m.model,categoryCode:m.categoryCode}}));
  const checked=assessEquipment(entries,dir,true,false);
  assert.equal(checked.filter(r=>r.asset?.modelId&&r.asset.points.length===0).length,545);
  assert.equal(checked.filter(r=>r.asset&&!r.asset.modelId&&r.check).length,70);
  const categories=['TRK','Автосамосвал','Haul truck','EXC'].map((categoryCode,row)=>({row,input:{
    site:'Mine',code:'Q'+row,name:'Truck',manufacturer:'BELAZ',model:'75131',categoryCode}}));
  assert.deepEqual(assessEquipment(categories,dir,true,false).map(r=>r.asset?.specs.kw),[1194,1194,1194,undefined]);
  assert.deepEqual(assessEquipment(categories,dir,false,false).map(r=>r.asset?.subtype),['Автосамосвал','Автосамосвал','Автосамосвал','Экскаватор']);
  const file=new File(['Site,Code,Name,Category,Brand,Model,kw\nMine,Q1,Truck,VEH,belaz,75131,1105\nMine,Q2,Truck,VEH,BELAZ,75131,'],'mining.csv');
  const csv=await readEquipmentFile(file);
  assert.deepEqual(assessEquipment(csv.entries,dir,true,false).map(r=>r.asset.specs),[{kw:1105},{kw:1194}]);
  assert.deepEqual(assessEquipment(csv.entries,dir,false,false).map(r=>r.asset.specs),[{kw:1105},{}]);
});

test('an older saved model takes precedence without touching its version, points or history',async()=>{
  const stock=(await directory()).models.find(m=>m.model==='75131');
  const point={code:'M1',name:'Gearbox',axis:'X',shaftName:'S1'};
  const saved={id:stock.mining.id,categoryCode:'VEH',model:'75131',manufacturer:'Belaz',version:3,specs:{kw:1110},points:[point],source:'Nameplate'};
  const session={id:'kept',name:'Saved measurement'};
  await write([['equipmentModels',saved],['sessions',session]]);
  const dir=await directory();
  const matches=dir.models.filter(m=>modelKey(m)===modelKey(stock));
  assert.equal(matches.length,1);
  const [found]=matches;
  assert.equal(found.id,saved.id);
  assert.equal(found.builtin,undefined);
  assert.equal(found.mining.group,'TRK');
  assert.deepEqual(found.specs,saved.specs);
  assert.deepEqual(found.points,[point]);
  assert.deepEqual(await get('equipmentModels',saved.id),saved);
  assert.deepEqual(await get('sessions',session.id),session);
  const edited=await post('/equipment-models',{...saved,specs:{kw:1120}});
  assert.equal(edited.version,4);
  assert.equal((await directory()).models.filter(m=>m.mining).length,615);
  assert.throws(()=>configureWorkspace({...profile,workspaceId:'d'.repeat(64)}),/Reload/);
  configureWorkspace({...profile,roles:['operator'],role:'operator'});
  const other=(await withMiningModels([])).find(m=>m.model==='75131');
  assert.deepEqual(other.specs,{kw:1194});
  await assert.rejects(post('/equipment-models',saved),e=>e.status===403);
});
