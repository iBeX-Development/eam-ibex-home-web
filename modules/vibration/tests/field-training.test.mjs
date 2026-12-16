import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserApi } from '../src/preview/api.js';
import { configureWorkspace, get, list, write } from '../src/preview/store.js';
import { createBackup, restoreBackup } from '../src/preview/backup.js';
import { teachingData, train, plan, sampleWindows, extract, predict } from '../src/research/field-models.js';
import { inventory, fitWorkspace, registry, applyModel, decide, compatible, passes, saveLabels, state } from '../src/research/training.js';
import { workflowDetails } from '../src/workflow-details.js';
import { drawFlowsheet } from '../src/flowsheet-layout.js';
import { captureForm } from '../src/iot-import.js';
import { parseMeasurement } from '../src/preview/dsp.js';
import { sha256 } from '../src/research/evaluation.js';

function access(role='analyst') {
  configureWorkspace({ workspaceId: '4'.repeat(64), owner: false, name:'QA', role,
    roles: role==='analyst'?['analyst','operator']:role==='operator'?['operator']:[] });
}
access();
const wave = (index, frequency) => Float64Array.from({length:2048}, (_, j) =>
  Math.sin(2*Math.PI*(frequency+index*.1)*j/2048) + .01*Math.cos(j*.09+index));
async function save(form, idempotencyKey=crypto.randomUUID()) {
  globalThis.Worker = class ImportHarness {
    terminate(){}
    async postMessage(m){
      try { this.onmessage({data:{result:await parseMeasurement(m.file,m.manifest,m.sessionRpm,m.speedFile)}}); }
      catch(e){ this.onmessage({data:{issue:{code:e.code,detail:e.message}}}); }
    }
  };
  let result;
  try { result = await browserApi('/imports',{method:'POST',body:form,idempotencyKey}); }
  finally { delete globalThis.Worker; }
  assert.equal(result.status,'READY',JSON.stringify(result.issue));
  return result.recordId;
}
async function recording(i, f) {
  const form = new FormData();
  const csv = 'Time,X\n' + Array.from(wave(i,f),(x,j)=>j/2048+','+x).join('\n');
  form.set('file',new File([csv],'wave-'+i+'.csv'));
  form.set('manifest',JSON.stringify({kind:'waveform',format:'csv',layout:'csv_simple',sheet:'Signal',
    timeColumn:0,timeUnit:'s',declaredRateHz:2048,rpm:600,channels:[{column:1,name:'X',axis:'X',unit:'m/s²'}]}));
  form.set('session', JSON.stringify({pointId:'P01-M1', key:crypto.randomUUID(),
    measurement:{name:'Record '+i, measuredAt:'2026-12-10T09:00:00+08:00',operatingMode:'Steady'}}));
  return save(form);
}

test('without files, fit three algorithms on simulated signals, never make them operational',async()=>{
  const run=await fitWorkspace({demo:true, name:'Demo'});
  assert.equal(run.data.inputs.length,24);
  assert.equal(run.data.split.train,18);
  assert.equal(run.data.models.length,3);
  for(const m of run.data.models) {
    assert.equal(m.metrics.trials,6);
    assert.equal(passes(run.data,m),false);
    await assert.rejects(decide(run.id,m.id,'approved','Demo','pending'),/BAD_MODEL/);
    await assert.rejects(applyModel(run.id,m.id,{}),/NOT_APPROVED/);
  }
  assert.equal((await list('records')).length,0);
  assert.equal((await list('experiments')).length,0);
});
test('independent group holdout, no feature or normalization leakage', async()=>{
  const inputs=await teachingData();
  const rows=inputs.map((r,i)=>({...r,group:'pair'+Math.floor(i/2)}));
  const original=train(rows,true);
  const {validation}=original.split;
  assert.ok(validation.some(Boolean));
  for(let i=0;i<rows.length;i+=2) assert.equal(validation[i],validation[i+1]);
  const changed=train(rows.map((r,i)=>validation[i]?{...r,features:r.features.map(x=>x*70+333)}:r),true);
  for(const [i,m] of original.models.entries()){
    assert.deepEqual(m.params,changed.models[i].params);
    assert.deepEqual(m.scale,changed.models[i].scale);
    assert.equal(predict(m,rows[0].features).length,3);
  }
  assert.throws(()=>plan([rows[0],rows[1]],true),/TWO_CLASSES/);
  assert.throws(()=>plan([rows[0],rows[8]],true),/GROUP_COUNT/);
  assert.throws(()=>plan([...rows,rows[0]],true),/DUPLICATE/);
  assert.throws(()=>plan([...rows,{...rows[0],source:'different'}],true),/DUPLICATE/);
  assert.throws(()=>plan([...rows.slice(1),{...rows[0],unit:'A'}],true),/PROFILE/);
  assert.throws(()=>plan(rows.map(r=>({...r,session:'same'})),true),/GROUP_OVERLAP/);
  assert.throws(()=>plan([{...rows[0],reference:'   '}],true),/NO_LABEL/);
  assert.throws(()=>sampleWindows([1,2,3]),/SHORT/);
  await assert.rejects(extract(new Float64Array(1024),2048),/BAD_SIGNAL/);
});
test('workspace CSV imports → labels → training → review → independent IoT prediction → revocation and backup',async()=>{
  const labels = new Map();
  for(let i=0;i<10;i++) labels.set(await recording(i,i<5?42:356),i<5?'healthy':'outer');
  const sources=(await inventory()).map((r,i)=>({...r,label:labels.get(r.id),reference:'QC-'+i}));
  assert.equal(sources.length,10);
  assert.ok(sources.every(r=>!r.issue));
  await saveLabels(sources);
  const inputs=await inventory();
  assert.ok(inputs.every(r=>r.saved&&r.reference));
  access('viewer');
  await assert.rejects(fitWorkspace({rows:inputs}), /role/);
  access('operator');
  await assert.rejects(fitWorkspace({rows:inputs,threshold:0}), /THRESHOLD/);
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(fitWorkspace({rows:inputs,signal:cancel.signal}), /CANCEL/);
  const run=await fitWorkspace({name:'Local',rows:inputs,threshold:80});
  assert.equal((await fitWorkspace({name:'Local',rows:[...inputs].reverse(),threshold:80})).id,run.id);
  assert.equal(run.data.split.train,8);
  const chosen = run.data.models.find(m=>m.id==='centroid');
  assert.equal(chosen.metrics.accuracy,1);
  assert.equal(passes(run.data,chosen),true);
  assert.equal(passes(run.data,{metrics:{macroF1:.7,recalls:[1,1]}}),false);
  assert.equal(passes(run.data,{metrics:{macroF1:.9,recalls:[0,1]}}),false);
  await assert.rejects(decide(run.id,'centroid','approved','QC','pending'),/role/);
  access();
  await assert.rejects(decide(run.id,'centroid','approved',' ','pending'),/REASON/);
  await assert.rejects(applyModel(run.id,'centroid',inputs[0]),/NOT_APPROVED/);
  await decide(run.id,'centroid','approved','QC','pending');
  await assert.rejects(decide(run.id,'centroid','rejected','stale','pending'),/STALE/);
  await assert.rejects(applyModel(run.id,'centroid',inputs[0]),/IN_SAMPLE/);
  assert.equal(compatible(run,inputs[0]),false);
  const samples=wave(15,356);
  const bytes=Float32Array.from({length:samples.length*3},(_,j)=>samples[Math.floor(j/3)]*(1+j%3)).buffer;
  const form=await captureForm({id:'reg',deviceId:'S-1',sensorId:'S-1',pointId:'P01-M1',name:'Field'},
    {id:'QA-1',mode:'Steady',captured:'2026-12-11T09:00:00+08:00',values:{rpm:600},flags:[],stream:'live',
      wave:{format:'f32le',frames:samples.length,unit:'m/s²',gain:1,fs_hz:2048,sha256:await sha256(bytes)}},bytes);
  const fresh=await save(form);
  const incoming=(await inventory()).find(r=>r.id===fresh);
  assert.ok(incoming.iot);
  assert.ok(compatible(run,incoming));
  const estimate=await applyModel(run.id,'centroid',incoming);
  assert.equal(estimate.label,'outer');
  assert.equal(estimate.limited,true);
  await decide(run.id,'centroid','revoked','QC','approved');
  await assert.rejects(applyModel(run.id,'centroid',incoming), /NOT_APPROVED/);
  await decide(run.id,'forest','rejected','QC','pending');
  const result=(await registry()).find(x=>x.id===run.id);
  assert.equal(state(result,'forest'),'rejected');
  assert.equal(state(result,'centroid'),'revoked');
  assert.equal((await restoreBackup(await createBackup(),false)).newRows,0);
  const backup = await createBackup();
  const previous = await get('trainingRuns',run.id);
  await write([['trainingRuns',{id:run.id},'delete'], ...result.decisions.map(d=>['modelDecisions',{id:d.id},'delete'])]);
  assert.equal((await restoreBackup(backup,true)).applied,true);
  const restored = (await registry()).find(x=>x.id===run.id);
  assert.equal(restored.hash,previous.hash);
  assert.equal(state(restored,'centroid'),'revoked');
  await assert.rejects(applyModel(run.id,'centroid',incoming),/NOT_APPROVED/);
  const damaged=await get('trainingRuns',run.id);
  damaged.data.models[0].metrics.macroF1=0;
  await write([['trainingRuns',damaged]]);
  await assert.rejects(decide(run.id,'nearest','approved','QC','pending'),/BAD_MODEL/);
  await assert.rejects(restoreBackup(await createBackup()),{code:'BACKUP_INVALID'});
  await write([['trainingRuns',previous]]);
  const stale = await get('records',fresh);
  await write([['records',{...stale,inputRevisionId:'new'}]]);
  await assert.rejects(saveLabels([{...incoming,label:'outer',reference:'QC'}]),/STALE/);
  await write([['records',stale]]);

});
test('the flowsheet distinguishes file intake from saved measurement training',()=>{
  const pos={datasets:{x:2,top:1,bottom:3,width:2},input:{x:0,top:6,width:2},measurements:{x:2,top:6,width:2}};
  const links=drawFlowsheet(pos,10,false);
  assert.ok(links.some(l=>l.from==='measurements'&&l.to==='datasets'&&!l.path.includes('NaN')));
  assert.ok(links.some(l=>l.from==='datasets'&&l.to==='input'));
  assert.ok(workflowDetails.datasets.some(s=>s.id==='train'));
  assert.ok(workflowDetails.datasets.some(s=>s.branches?.some(b=>b.flow==='monitoring')));
});
test('reference, failed quality and trend data cannot enter training',async()=>{
  const {referenceSha} = await import('../src/preview/measurement-provenance.js');
  const {default:prints} = await import('../src/research/source-fingerprints.json',{with:{type:'json'}});
  const validation=Object.keys(prints).find(k=>prints[k].partition==='validation');
  const template=(await list('records'))[0];
  const blocked=[
    {sourceSha256:validation}, {sourceSha256:referenceSha}, {manifest:{iot:{synthetic:true}}},
    {signalKind:'trend'}, {sampleCount:42}, {flags:[{code:'CONSTANT_SIGNAL'}]},
    {uniformRanges:[{firstSample:0,sampleCount:100}]},
  ];
  for (const [i,delta] of blocked.entries()) {
    const row={...template,...delta,id:'bad-'+i};
    await write([['records',row]]);
    const candidate=(await inventory()).find(item=>item.id===row.id);
    assert.ok(candidate.issue);
    await assert.rejects(saveLabels([{...candidate,label:'healthy',reference:'test'}]),new RegExp(candidate.issue));
    await write([['records',row,'delete']]);
  }
});

test('IoT intake distinguishes trends, review, saved XYZ, manual groups and reviewed limitations',async()=>{
  access();
  const {captureState}=await import('../src/research/training.js');
  const device={id:'reg',deviceId:'S-1',sensorId:'S-1',pointId:'P01-M1',name:'Field'};
  assert.equal((await captureState({inputState:'valid'},device)).status,'trend');
  const fresh=[];
  for(let i=0;i<8;i++){
    const samples=wave(60+i,i<4?85:382);
    const bytes=Float32Array.from({length:samples.length*3},(_,j)=>samples[Math.floor(j/3)]*(1+j%3)).buffer;
    const p={id:'bench-'+i,device:'reg',mode:'Steady',captured:'2026-12-11T09:00:00+08:00',values:{rpm:600},flags:[],stream:'live',
      eventId:i<2?'one-event':undefined,inputState:'limited',wave:{format:'f32le',frames:samples.length,unit:'m/s²',gain:1,fs_hz:2048,sha256:await sha256(bytes)}};
    assert.equal((await captureState({...p,inputState:'review'},device)).status,'review');
    assert.equal((await captureState(p,device)).status,'save');
    const id=await save(await captureForm(device,p,bytes),'iot-'+p.id);
    const info=await captureState(p,device);
    assert.equal(info.recordId,id);
    assert.equal(info.status,i<2?'label':'confirm');
    const r=(await inventory()).find(row=>row.id===id);
    assert.equal(r.group,i<2?'one-event':'');
    const row={...r,label:i<4?'healthy':'outer',reference:'report-'+i};
    if(i>=2){
      await assert.rejects(saveLabels([{...row,group:'bench-'+i,groupConfirmed:true}]),/GROUP_REQUIRED/);
      await assert.rejects(fitWorkspace({rows:[{...row,group:'trial-X'}]}),/GROUP_REQUIRED/);
      row.group='trial-'+Math.floor(i/2);
      row.groupConfirmed=true;
    }
    fresh.push(row);
  }
  assert.throws(()=>plan(fresh.map((r,i)=>i===1?{...r,group:'other'}:r)),/GROUP_OVERLAP/);
  await saveLabels(fresh);
  const records=(await inventory()).filter(r=>fresh.some(f=>f.id===r.id));
  const run=await fitWorkspace({name:'IoT trials',rows:records,threshold:50});
  const held=new Map();
  run.data.inputs.forEach((row,i)=>{
    const inTest=run.data.split.validation[i];
    if(held.has(row.group))assert.equal(held.get(row.group),inTest);
    held.set(row.group,inTest);
  });
  assert.equal(held.size,4);
  const model=run.data.models.find(m=>passes(run.data,m));
  assert.ok(model);
  await assert.rejects(decide(run.id,model.id,'approved','review','pending'),/CHECK_LIMITS/);
  const approval=await decide(run.id,model.id,'approved','review','pending',true);
  assert.ok(approval.limitsReviewed);
  await decide(run.id,model.id,'revoked','recheck','approved');
  await assert.rejects(applyModel(run.id,model.id,records[0]),/NOT_APPROVED/);
});
