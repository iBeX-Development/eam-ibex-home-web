import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { handleVibrationRequest } from '../server/index.js';
import { workspaceProfile } from '../server/workspace.js';
import { browserApi } from '../src/preview/api.js';
import { configureWorkspace, write, get } from '../src/preview/store.js';
import { channelIssue, assessmentPlan, overlaps, ruleKey, assessmentScope } from '../src/preview/standard-assessment.js';
import { checkFrozen } from '../src/preview/standard-report.js';
import { makeExport } from '../src/preview/export.js';
import { reviewService, verifyDecision } from '../src/preview/standard-workflow.js';
import { drawFlowsheet } from '../src/flowsheet-layout.js';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../../../drizzle/0018_vibration_standard_reviews.sql',import.meta.url),'utf8'));
sql.exec(`CREATE TABLE vibration_user_profiles (user_id TEXT, display_name TEXT, created_at TEXT);
CREATE TABLE vibration_workspace_owner (user_id TEXT, singleton INTEGER);
CREATE TABLE vibration_workspace_roles (user_id TEXT, role TEXT);
INSERT INTO vibration_workspace_owner VALUES ('author',1);
INSERT INTO vibration_user_profiles VALUES ('author','A','1'),('reviewer','B','2'),('reader','C','3'),('other','D','4');
INSERT INTO vibration_workspace_roles VALUES ('reviewer','analyst'),('reader','viewer'),('other','analyst');`);
const db={prepare(s){
  const stmt=sql.prepare(s);
  const statement=(...args)=>({bind:statement,all:()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)})});
  return statement();
}};
const profile=await workspaceProfile({userId:'author'},{owner:true,name:'Author',role:'admin',roles:['admin','analyst','operator']});
const reviewer=(await workspaceProfile({userId:'reviewer'},{})).workspaceId;
configureWorkspace(profile);
const request=(user,path,options)=>handleVibrationRequest(new Request('https://test.local'+path,{
  ...options,headers:{...options.headers,origin:'https://test.local'}}),{PROFILE_DB:db},{userId:user});
const originalFetch=globalThis.fetch;
globalThis.fetch=(path,options)=>path.endsWith('NotoSans-Regular.ttf') ?
  Promise.resolve(new Response(readFileSync(new URL('../public/fonts/NotoSans-Regular.ttf',import.meta.url)))) :
  request('author',path,options);
test.after(()=>{globalThis.fetch=originalFetch;sql.close();});
async function peer(body,user='reviewer') {
  const response=await request(user,'/api/account/standard-reviews',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return response.json();
}
const post=(route,body)=>browserApi(route,{method:'POST',body});
const status=(rule,status,by=reviewer)=>post('/standards/'+rule.id+'/status',{status,reviewer:by});
const a={equipment:'M-01',equipmentId:'mine-1-motor',equipmentLocation:'Company / North',point:'M1',pointId:'p1',
  axis:'X',quantity:'acceleration',unit:'m/s²',regime:'Steady',startHz:10,endHz:100,limit:2,
  rpmMode:'range',rpmMin:900,rpmMax:1100,loadMode:'range',loadMin:25,loadMax:80};
await write([['equipment',{id:a.equipmentId,code:'M-01',organization:'Company',site:'North'}],
  ['equipment',{id:'mine-2-motor',code:'M-01',organization:'Company',site:'South'}],
  ['points',{id:'p1',code:'M1',equipmentId:a.equipmentId}],['points',{id:'p2',code:'M1',equipmentId:'mine-2-motor'}]]);
const channel={id:'x',name:'Signal',axis:'X',equipmentId:a.equipmentId,equipmentCode:a.equipment,equipmentLocation:a.equipmentLocation,
  pointId:a.pointId,pointCode:a.point,operatingMode:'Steady',measuredRpm:950,rpm:950,loadCondition:'75%',quantity:a.quantity,
  measuredAt:'2026-09-02T01:00:00Z',unit:a.unit,sampleRate:1024,sensorId:'A',sourceDataset:null,flags:[],
  calibration:{pointId:a.pointId,sensorId:'A',unit:a.unit,validFrom:'2026-01-01',validBefore:'2027-01-01',certificate:{sha256:'b'.repeat(64)}}};
const band={id:'b1',analysisId:'run1',channelId:'x',method:'psd',kind:'band',unit:a.unit,startHz:10,endHz:100,value:2};
const run={id:'run1',channels:[channel],evidence:[band],status:'SUCCEEDED',series:[],createdAt:new Date().toISOString()};
const base={status:'active',id:'standard',code:'TEST',clause:'Table 1',createdById:profile.workspaceId,approval:{reviewer},applicability:assessmentScope(a)};
async function draft(changes={},fields={}) {
  const form=new FormData();
  form.append('metadata',JSON.stringify({title:'Test method',edition:'A',publisher:'Test',url:'https://example.org/rule',
    code:'TEST',clause:'Table 1',metric:a.quantity,equipment:a.equipment,unit:a.unit,regime:a.regime,
    applicability:{...a,...changes},...fields}));
  return post('/standards',form);
}
async function activate(d) {
  const submitted=await status(d,'review');
  const approval=await peer({action:'approve',id:submitted.reviewId,note:'Matched test document'});
  assert.equal(approval.status,'approved');
  return status(submitted,'active');
}
test('01 | same codes never link another site, asset or point, even after a display name collision',async()=>{
  for (const prop of [{equipmentId:'mine-2-motor'},{pointId:'p2'},{equipmentLocation:'Company / South'}]) {
    assert.equal(channelIssue(base,{...channel,...prop}),'asset');
  }
  await assert.rejects(draft({pointId:'p2'}),{code:'STANDARD_SCOPE_INVALID'});
  const second=await draft({equipmentId:'mine-2-motor',pointId:'p2',equipmentLocation:'Company / South'});
  assert.notEqual(second.key,ruleKey(base));
});
test('02 | X, Y, Z, point and band have different rule identities. Old rules require new review',()=>{
  const key=ruleKey(base);
  for (const change of [{axis:'Y'},{axis:'Z'},{pointId:'p2'},{startHz:12}]) {
    const next={...base,applicability:assessmentScope({...a,...change})};
    assert.notEqual(key,ruleKey(next));
    assert.equal(overlaps(base,next),false);
  }
  assert.equal(channelIssue({...base,applicability:{...a}},channel),'legacy');
  assert.equal(channelIssue({...base,validThrough:'2000-01-01'},channel),'period');
});
test('03 | contradictory quantity, asset, band, units, validity and missing conditions are rejected on write',async()=>{
  for (const change of [{metric:'velocity'},{unit:'mm/s'},{band:'1–9 Hz'},{equipment:'P-99'},{validFrom:'2026-02-30'}]) {
    await assert.rejects(draft({},change),{code:'STANDARD_SCOPE_INVALID'});
  }
  for (const change of [{unit:'mm/s'},{rpmMode:''},{loadMode:''},{endHz:9},{axis:'N/A'}]) {
    await assert.rejects(draft(change),{code:'STANDARD_SCOPE_INVALID'});
  }
});
test('04 | measured RPM, load, origin and signal quality are enforced before PSD comparison',()=>{
  for(const [change,reason] of [[{measuredRpm:null,rpm:950},'speed'],[{measuredRpm:1101},'speed'],[{loadCondition:'90%'},'load'],
    [{loadCondition:'75'},'load'],[{sourceDataset:'research'},'origin'],[{synthetic:true},'origin'],[{calibration:null},'calibration']]) {
    assert.equal(channelIssue(base,{...channel,...change}),reason);
  }
  const reason=r=>assessmentPlan([r],[base],['b1']).lines[0].issue;
  assert.equal(reason({...run,evidence:[{...band,method:'fft'}]}),'method');
  assert.equal(reason({...run,evidence:[{...band,endHz:88}]}),'band');
  assert.equal(reason({...run,channels:[{...channel,sampleRate:100}]}),'range');
  assert.equal(reason({...run,evidence:[band,{...band,id:'wrong',unit:'mm/s'}]}),'invalid');
  assert.equal(reason({...run,evidence:[band,{...band,id:'wrong',value:NaN}]}),'invalid');
  assert.equal(reason(run),null);
});
test('05 | server accepts a decision only from the assigned analyst, once, on the submitted revision',async()=>{
  const d=await draft();
  assert.equal((await draft()).id,d.id);
  await assert.rejects(status(d,'active'));
  await assert.rejects(status(d,'review',profile.workspaceId),{code:'INDEPENDENT_REVIEW_REQUIRED'});
  const list=await reviewService({action:'list'});
  assert.ok(list.reviewers.some(r=>r.id===reviewer));
  assert.equal(list.reviewers.length,2);
  const submitted=await status(d,'review');
  await assert.rejects(status(submitted,'active'),{code:'INDEPENDENT_REVIEW_REQUIRED'});
  const id=submitted.reviewId;
  const command={action:'approve',id,note:'Reviewed'};
  assert.equal((await peer(command,'reader')).code,'ACCESS_DENIED');
  assert.equal((await peer(command,'other')).code,'REVIEW_CHANGED');
  assert.equal((await peer(command,'author')).code,'REVIEW_CHANGED');
  assert.equal((await peer({action:'list'},'other')).items.length,0);
  assert.equal((await peer({action:'list'})).items[0].packet.id,d.id);
  assert.equal((await peer({...command,action:'return'})).status,'returned');
  assert.equal((await peer(command)).code,'REVIEW_CHANGED');
  await assert.rejects(status(submitted,'active'));
  const released=await status(submitted,'draft');
  const x=await activate(released);
  await assert.rejects(verifyDecision({...x,applicability:{...x.applicability,limit:25}}),{code:'INVALID_REVIEW'});
  const alt=await draft({},{edition:'B'});
  await assert.rejects(status(alt,'review'),{code:'STANDARD_CONFLICT'});
  const overlap=await draft({rpmMax:1200});
  await assert.rejects(status(overlap,'review'),{code:'STANDARD_CONFLICT'});
  for(const axis of ['Y','Z']) await activate(await draft({axis}));
  assert.equal((await get('standards',x.id)).status,'active');
});

const assess=async(r,ids)=>{
  await write([['runs',r]]);
  const review=await post('/reviews',{analysisIds:[r.id],reason:'Validate the recorded measurements'});
  const decision=await post('/reviews/'+review.id+'/decisions',{decision:'APPROVE',reason:'Reviewed signals',evidenceIds:ids});
  const result=await browserApi('/reports/standard-preview?analyses='+r.id+'&decisions='+decision.id);
  const params={title:'Assessment test',analysisIds:[r.id],decisionIds:[decision.id],conclusion:'Inspect shaft'};
  const save=value=>post('/reports',{...params,standardAssessment:value});
  const approve=doc=>post('/reports/'+doc.id+'/approvals',{versionId:doc.versionId,decisionId:decision.id});
  return {result,save,approve};
};
test('06 | report computes exact equality and text, general reports are separate and tampering blocks approval',async()=>{
  const {result,save,approve}=await assess(run);
  assert.equal(result.complete,true);
  assert.equal(result.outcome,'meets');
  await assert.rejects(save({...result,outcome:'fails'}),{code:'STANDARD_OUTCOME_MISMATCH'});
  const general=await save(null);
  assert.equal((await browserApi('/reports/'+general.id)).snapshot.standardAssessment,null);
  const doc=await save({...result,comparison:'Invented opposite finding',source:'Invalid'});
  const stored=await get('reports',doc.id);
  const assessment=stored.versions[0].snapshot.standardAssessment;
  assert.equal(assessment.comparison,result.comparison);
  assert.equal(assessment.source,result.source);
  stored.versions[0].snapshot.conclusion='modified';
  await write([['reports',stored]]);
  await assert.rejects(approve(doc),{code:'REPORT_DIGEST_MISMATCH'});
});
test('07 | all channels and all reviewed rows are mandatory. Superseding X leaves Y, Z and approved exports intact',async()=>{
  const r={...run,id:'run2',channels:[channel,{...channel,id:'y',axis:'Y'}],evidence:[
    {...band,analysisId:'run2',id:'xx1'},
    {...band,analysisId:'run2',id:'xx2',value:2.0000001},
    {...band,analysisId:'run2',id:'yy1',channelId:'y',value:1.7}]};
  const partial=await assess(r,['xx1','yy1']);
  assert.equal(partial.result.complete,false);
  assert.equal(partial.result.lines[0].issue,'unreviewed');
  await assert.rejects(partial.save(partial.result),{code:'STANDARD_SCOPE_MISMATCH'});
  const {result,save,approve}=await assess(r);
  assert.equal(result.complete,true);
  assert.equal(result.outcome,'fails');
  assert.equal(result.lines.length,2);
  assert.equal(result.references.length,2);
  assert.deepEqual(result.evidenceIds,['xx1','xx2','yy1']);
  await assert.rejects(save({...result,evidenceIds:['xx1','yy1']}),{code:'STANDARD_SCOPE_MISMATCH'});
  await assert.rejects(save({...result,lines:result.lines.slice(1)}),{code:'STANDARD_REVIEW_REQUIRED'});
  const doc=await save(result),pending=await save(result);
  await approve(doc);
  const x=result.references.find(ref=>ref.applicability.axis==='X');
  const replaced=await activate(await draft({limit:4},{edition:'C',replacesId:x.id}));
  assert.ok(replaced.version>x.version);
  assert.equal((await get('standards',x.id)).status,'archived');
  const active=(await browserApi('/standards?status=active')).items;
  assert.deepEqual(active.map(ref=>ref.applicability.axis).sort(),['X','Y','Z']);
  await assert.rejects(approve(pending));
  const saved=await browserApi('/reports/'+doc.id);
  assert.equal(saved.snapshotSha256,doc.snapshotSha256);
  assert.equal(saved.status,'APPROVED');
  checkFrozen(saved.snapshot.standardAssessment,[r],r.evidence.map(row=>({row})));
  const exported=await makeExport('xlsx',{...saved,lang:'en'},[]);
  const zip=unzipSync(new Uint8Array(await exported.arrayBuffer()));
  const sheet=strFromU8(zip['xl/worksheets/sheet3.xml']);
  for(const text of ['2.0000001','xx2','yy1','Does not meet','Meets',x.id])assert.ok(sheet.includes(text),text);
  const pdf=await makeExport('pdf',{...saved,lang:'mn'},[]);
  assert.equal(pdf.type,'application/pdf');
  assert.ok(pdf.size>2000);
});
test('review pathway displays the standard feeding both spectrum and report',()=>{
  const positions={};
  for(const [key,left,top] of [['standards',850,50],['analysis',430,245],['report',850,245]]) {
    positions[key]={left,top,x:left+80,y:top+60,width:160,height:120,right:left+160,bottom:top+120};
  }
  assert.ok(drawFlowsheet(positions,600,false,'all').some(l=>l.route==='standardBand'));
  const links=drawFlowsheet(positions,600,false,'review');
  assert.deepEqual(links.filter(l=>l.from==='standards').map(l=>l.to).sort(),['analysis','report']);
});
test('signed legacy snapshots keep their digest and export, while their unbound rules cannot be used for a new assessment',async()=>{
  const {save}=await assess({...run,id:'legacy-run',evidence:[{...band,analysisId:'legacy-run'}]});
  const draft=await save(null);
  const stored=await get('reports',draft.id);
  const revision=stored.versions[0];
  const legacy={id:'legacy-ref',status:'active',code:'HISTORY',edition:'2019',version:1,
    applicability:{equipment:'M-01',point:'M1',axis:'X',regime:'Steady',unit:'m/s²',quantity:'acceleration',startHz:10,endHz:100,limit:2}};
  revision.snapshot.standardAssessment={reference:legacy,referenceId:legacy.id,source:'HISTORY 2019',clause:'Table A',
    outcome:'meets',scope:'Motor',comparison:'RMS 2',evidenceIds:[band.id]};
  revision.status='APPROVED';
  revision.approvedAt='2026-10-15T08:00:00.000Z';
  const bytes=new TextEncoder().encode(JSON.stringify(revision.snapshot));
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
  revision.snapshotSha256=digest;
  await write([['reports',stored]]);
  const workbook=await post('/reports/'+draft.id+'/exports',{format:'xlsx',versionId:draft.versionId,lang:'mn'});
  assert.ok((await get('exports',workbook.id)).blob.size>500);
  assert.equal((await browserApi('/reports/'+draft.id)).snapshotSha256,digest);
  assert.equal(assessmentPlan([run],[legacy],[band.id]).complete,false);
  await assert.rejects(save(revision.snapshot.standardAssessment),{code:'STANDARD_SCOPE_MISMATCH'});
});
