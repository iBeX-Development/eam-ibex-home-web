import 'fake-indexeddb/auto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {withMiningModels,optionSpecs,modelSearchTerms} from '../src/preview/mining/catalogue.js';
import {modelEvidence,gearRows,sourceIndex,hasRatios,bearingCandidates,suggestedSpecs} from '../src/preview/mining/research.js';
import {catalogueRows} from '../src/preview/catalogue-v47.js';
import {nearbyReferenceSpeeds,bearingAt} from '../src/preview/bearings.js';
import {browserApi as api} from '../src/preview/api.js';
import {duplicateCheck} from '../src/preview/equipment-registry.js';
import {assessEquipment} from '../src/preview/equipment-import.js';
import {prepareInstallation,positionOf} from '../src/preview/mining/assembly.js';
import {createBackup,restoreBackup} from '../src/preview/backup.js';
import {configureWorkspace,list,get} from '../src/preview/store.js';
const models=await withMiningModels([]), model=name=>models.find(m=>m.model===name);
const admin={workspaceId:'2'.repeat(64),name:'Registry',role:'admin',roles:['admin','operator','analyst']};
const post=(url,body)=>api(url,{method:'POST',body});
const read=rel=>readFileSync(new URL(rel,import.meta.url));
configureWorkspace(admin);

test('every source, field, group and catalogue ID is traceable, with no orphaned models',async()=>{
  const sources=await sourceIndex(),v1=JSON.parse(read('../src/preview/mining/catalogue-v1.json'));
  const base=new Set(v1.models.map(m=>'mining:'+m.id));
  assert.equal(base.size,545);
  assert.equal(models.filter(m=>base.has(m.id)).length,545);
  assert.equal(Object.keys(sources).length,126);
  assert.equal(new Set(Object.values(sources).map(s=>s.url)).size,126);
  for(const s of Object.values(sources))assert.equal(new URL(s.url).protocol,'https:');
  let sum=0,speeds=0,proposals=0,labels=new Set();
  for(const m of models){
    const info=m.mining,facts=await modelEvidence(info);
    assert.equal(facts.length,info.count);
    assert.ok(facts.length);
    if(info.proposal){proposals++;assert.deepEqual(m.specs,{});}
    if(!info.proposal&&info.rpmCount)speeds++;
    for(const f of facts){
      assert.ok(f.en&&f.source&&info.sources.includes(f.src),m.model+' '+f.src);
      labels.add(f.field);
    }
    const proposed=suggestedSpecs(m,facts);
    assert.equal(proposed.rpm,undefined);
    if(info.kind==='series'||info.review)assert.deepEqual(proposed,{});
    sum+=facts.length;
  }
  assert.deepEqual([sum,speeds,proposals,labels.size],[5864,227,70,318]);
  assert.equal(suggestedSpecs(model('CT2436'),await modelEvidence(model('CT2436').mining)).kw,75);
});

test('all 31 dispositions are explicit, including old ABB lookups and linked batch values',async()=>{
  const reviews=models.map(m=>m.mining.review).filter(Boolean);
  assert.deepEqual(['rename','check','variant'].map(k=>reviews.filter(r=>r.action===k).length),[2,9,20]);
  for(const r of reviews.filter(r=>r.action==='rename')){
    const m=model(r.proposed);
    assert.ok(m&&modelSearchTerms(m).includes(r.current));
    const dir=await api('/equipment-directory');
    const [row]=assessEquipment([{row:2,input:{name:'Check',code:'M001',site:'A',manufacturer:'ABB',categoryCode:'MOT',model:r.current}}],dir,true,false);
    assert.equal(row.asset.model,m.model);
    assert.equal(row.asset.modelId,m.id);
    const local={...m,id:'own',builtin:undefined,model:r.current,specs:{rpm:1234}};
    const merged=await withMiningModels([local]);
    assert.equal(merged.length,615);assert.equal(merged.find(x=>x.id==='own').specs.rpm,1234);
  }
  for(const id of ['R 9800 G6','R 9400 G6','R 9600 G8','MS 2050X3','MS 1540X4','Scooptram ST18 S','Scooptram ST7','Scooptram ST7LP']){
    assert.deepEqual(model(id).specs,{});
    assert.ok(model(id).mining.options.length);
    for(const o of model(id).mining.options)assert.equal(optionSpecs(o).rpm,undefined);
  }
  assert.deepEqual(model('R 9800 G6').mining.options.map(optionSpecs),[{kw:2984},{kw:3000}]);
  assert.deepEqual(model('Scooptram ST7').mining.options.map(optionSpecs),[{load:6.8},{load:5.9}]);
  assert.deepEqual(model('IsaMill M5000').mining.options.map(optionSpecs),[{kw:1120},{kw:1200},{kw:1500}]);
  assert.equal(model('M3BP 280SMC 6').mining.reference['Эргүүлэх момент, Н·м'],undefined);
});

test('aliases cannot duplicate a serial or hide a previous local record',async()=>{
  const m=models.find(m=>m.mining.review?.action==='rename');
  const older={...m,model:m.mining.review.current,code:'A',serial:'000123',id:'saved1',builtin:false};
  const newer={...older,model:m.model,code:'B',id:'saved2'};
  assert.throws(()=>duplicateCheck([older])(newer),{code:'DUPLICATE_SERIAL'});
  assert.doesNotThrow(()=>duplicateCheck([older])({...newer,organization:'Mine 2'}));
  for(const pair of [[older,newer],[newer,older]]){
    const merged=await withMiningModels(pair);
    for(const item of pair)assert.equal(merged.find(m=>m.id===item.id).model,item.model);
  }
});

test('1,143 distinct gear rows stay on the corresponding paired NORD columns or SEW sizes',async()=>{
  const paired=new Set(),sew=new Set();
  for(const m of models.filter(hasRatios)){
    const t=await gearRows(m);
    assert.ok(t.length);
    for(const r of t){
      assert.ok(r.nominal>0&&r.exact>0);
      if(r.src==='M34'){
        assert.ok([r.model_a,r.model_b].includes(m.model));
        assert.ok(r.M2max_kNm>0&&r.J1_kgm2>0);paired.add(r);
      }else{
        assert.equal('X.F.. '+r.size,m.model);assert.ok(r.mn2_kNm>0);sew.add(r);
      }
    }
  }
  assert.deepEqual([paired.size,sew.size],[663,480]);
  const r=(await gearRows(model('SK 6207'))).find(x=>x.nominal===10);
  assert.deepEqual([r.exact,r.M2max_kNm],[10.27,19]);
});

test('clearance suffixes stay intact and all four actual RPM gaps have two user-selectable rows',()=>{
  const index=JSON.parse(read('../public/bearing-catalog/index.json')).models.map(m=>({...m,status:'active',brand:m.manufacturer,model:m.designation}));
  const bearings=models.filter(m=>m.mining.bearings?.length);
  let matched=0,exact=0,gaps=[];
  for(const m of bearings){
    const hits=bearingCandidates(m.mining.bearings,index,'DE');
    if(hits.length===0)continue;
    assert.equal(hits.length,1);
    matched++;
    const entry=index.find(x=>x.id===hits[0].id),rpm=m.specs.rpm;
    const data=read('../public/bearing-catalog/shard-'+entry.shard+'.bin');
    const rows=catalogueRows(JSON.parse(data[0]===31?gunzipSync(data):data)[entry.id]);
    const release={...entry,rows};
    if(bearingAt(release,rpm,'inner').issue==='missing'){
      const bounds=nearbyReferenceSpeeds(release,rpm,'inner');
      assert.deepEqual(bounds,[rpm-1,rpm+1]);
      for(const v of bounds)assert.ok(bearingAt(release,v,'inner').markers.length);
      gaps.push(rpm);
    }else exact++;
    assert.deepEqual(nearbyReferenceSpeeds(release,1,'inner'),[]);
    assert.deepEqual(nearbyReferenceSpeeds({...release,limitRpm:900},rpm,'inner'),[]);
  }
  assert.deepEqual([bearings.length,matched,exact],[99,26,22]);
  assert.deepEqual(gaps.sort(),[1485,1485,1491,1491]);
  assert.deepEqual(bearingCandidates([{end:'DE',code:'6309/C3'}],index,'DE'),[]);
});

test('installed components, point links, versions and backups stay isolated from historical readings',async()=>{
  const points=[{code:'M1',name:'Drive',axis:'X',shaftName:'S1'}];
  const installation={year:2020,designation:'D9812',evidence:'Plate 123',verified:true,
    units:[{kind:'ENG',code:'D1',model:'D9812',rpm:1800,parts:[{kind:'shaft',code:'S1',model:'Drive',points:['M1']}]}]};
  const asset=await post('/equipment',{categoryCode:'VEH',site:'A',code:'X2',name:'R 9800',points,installation});
  const url='/equipment/'+asset.id+'/installation';
  const before=await list('points');
  assert.equal(positionOf(asset.installation,points[0]),'D1 / S1 / Drive');
  const edited=await post(url,{version:1,installation:{...installation,year:2021}});
  assert.equal(edited.installationHistory[0].year,'2020');
  assert.equal(edited.installation.year,'2021');
  assert.equal(edited.installationVersion,2);
  await assert.rejects(post(url,{version:1,installation}),{code:'ASSET_CHANGED'});
  const stale=structuredClone(installation);
  stale.units[0].parts[0].points=['M2'];
  await assert.rejects(post(url,{version:2,installation:stale}),{code:'INSTALLATION_INVALID'});
  assert.throws(()=>prepareInstallation({...installation,evidence:''},points),{code:'INSTALLATION_INVALID'});
  assert.throws(()=>prepareInstallation({...installation,units:[...installation.units,...installation.units]},points),{code:'INSTALLATION_INVALID'});
  assert.deepEqual(await list('points'),before);
  assert.deepEqual(await get('equipment',asset.id),edited);
  assert.equal((await list('audit')).filter(r=>r.name==='equipment.installation.save').length,1);
  assert.equal((await restoreBackup(await createBackup())).conflicts.length,0);
  configureWorkspace({...admin,role:'viewer',roles:['viewer']});
  await assert.rejects(post(url,{version:2,installation}),e=>e.status===403);
});
