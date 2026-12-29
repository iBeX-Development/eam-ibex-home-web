import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserApi as read, readBrowserFile } from '../src/preview/api.js';
import { selectionItem, recordState } from '../src/preview/measurement-management.js';
import { configureWorkspace, databaseVersion, get, list, write } from '../src/preview/store.js';
import { analyzeSignals, parseMeasurement } from '../src/preview/dsp.js';
import { inventory } from '../src/research/training.js';

const owner = { workspaceId: '1'.repeat(64), owner: true, name: 'Test', role: 'admin', roles: ['operator', 'analyst', 'admin'] };
configureWorkspace(owner);
// Run the same parser and analysis as the browser worker against a generated XYZ sample.
globalThis.Worker = class {
  async postMessage(m) {
    try {
      const result = m.type === 'IMPORT'
        ? await parseMeasurement(m.file, m.manifest, m.sessionRpm, m.speedFile)
        : m.type === 'EXPORT' ? await (await import('../src/preview/export.js')).convertedWorkbook(m.entries, m.view)
        : analyzeSignals(m.inputs, m.methods, m.bands, m.profileId, m.advanced);
      this.onmessage({ data: { result } });
    } catch (error) { this.onmessage({ data: { issue: { code: error.code, detail: error.message } } }); }
  }
  terminate() {}
};
const post = (path, body) => read(path, { method: 'POST', body, idempotencyKey: crypto.randomUUID() });
const record = id => read('/records/' + id);
const manage = (action, rows, extra = {}) => post('/records/manage', { action, selection: rows.map(selectionItem), ...extra });
const move = (rows, destination) => manage('move', rows, { destination });
const destination = { type: 'point', equipmentId: 'M-03', pointId: 'M03-A1' };
const folder = { type: 'folder', name: 'Өдрийн ээлж' };
const trash = rows => manage('trash', rows, { confirmTrash: true });
const rate = 512;
const csv = 'Time,X,Y,Z\n' + Array.from({ length: rate }, (_, i) =>
  [i / rate, ...[15,30,60].map(f => Math.sin(2 * Math.PI * f * i / rate))].join(',')).join('\n');
const request = r => ({ inputRevisionIds:[r.inputRevisionId], channelIds:r.channelIds, methods:['fft'], profileId:'hann-welch-v1' });
const run = async r => read('/analyses/' + (await post('/analyses', request(r))).id);
async function samples(name, count) {
  const session = await post('/points/P01-M1/sessions', { name, measuredAt:'2026-12-28T16:54:00+08:00', operatingMode:'Steady' });
  const rows = [];
  for (let i=0; i<count; i++) {
    const form = new FormData();
    form.set('file', new File([csv], name + '-' + i + '.csv'));
    form.set('manifest', JSON.stringify({ sessionId:session.id, kind:'waveform', format:'csv', layout:'csv_simple',
      timeUnit:'s', declaredRateHz:rate, timeColumn:0, rpm:1500, sensorId:'ACC-01',
      channels:['X','Y','Z'].map((axis,k) => ({ column:k+1, name:axis, axis, unit:'m/s²' })) }));
    const result = await post('/imports', form);
    assert.equal(result.status, 'READY', JSON.stringify(result.issue));
    rows.push(await record(result.recordId));
  }
  return rows;
}

test('bulk actions cover every filtered page, with two-step recovery from archived trash', async () => {
  const [outside] = await samples('other', 1);
  const rows = await samples('bulk-test', 32);
  const path = '/records?manage=1&limit=30&search=bulk-test';
  const page = await read(path);
  assert.equal(page.items.length, 30);
  assert.equal(page.selection.length, 32);
  assert.deepEqual(page.counts, { active:32, archived:0, trash:0 });
  const change = await post('/records/manage', { action:'archive', selection:page.selection, reason:'End of shift' });
  assert.equal(change.changed, 32);
  assert.deepEqual((await read(path)).counts, { active:0, archived:32, trash:0 });
  assert.equal((await read('/overview')).records, 1);
  assert.deepEqual((await read('/records?includeFolders=0')).items.map(r => r.id), [outside.id]);
  assert.deepEqual((await inventory()).map(r => r.id), [outside.id]);
  const archived = await read(path + '&state=archived');
  await assert.rejects(post('/analyses', request(rows[0])), { code:'RECORD_INACTIVE' });
  await assert.rejects(post('/records/'+rows[0].id+'/classification', {baseRevision:0}), { code:'RECORD_INACTIVE' });
  await assert.rejects(manage('trash', archived.items), { code:'CONFIRM_TRASH' });
  assert.equal((await read(path+'&state=archived')).total, 32);
  const detail = (await read('/records/'+rows[0].id+'/history')).items[0];
  assert.equal(detail.reason, 'End of shift');
  assert.equal(detail.batchId, change.batchId);
  await post('/records/manage', { action:'trash', selection:archived.selection, confirmTrash:true });
  await trash([outside]);
  const bin = await read('/records?state=trash&limit=100');
  assert.equal(bin.items.length, 33);
  await assert.rejects(move(bin.items, folder), {code:'INVALID_RECORD_STATE'});
  await manage('restore', bin.items);
  assert.deepEqual((await read('/records')).counts, { active:1, archived:32, trash:0 });
  await manage('restore', (await read('/records?state=archived')).items);
  assert.equal((await read('/overview')).records, 33);
  assert.equal((await list('records')).length, 33);
});

test('a point move splits a shared session, keeps original XYZ and FFT, and supports new analyses and exports', async () => {
  const [a,b,c] = await samples('shared',3);
  const before = await run(a);
  const count = (await list('signals')).length;
  assert.equal((await move([a,b], destination)).changed, 2);
  const [first,second,untouched] = await Promise.all([a,b,c].map(r => record(r.id)));
  assert.deepEqual(untouched,c);
  assert.equal(first.sessionId, second.sessionId);
  assert.notEqual(first.sessionId,c.sessionId);
  assert.equal((await get('sessions',first.sessionId)).pointId,destination.pointId);
  assert.equal(first.manifest.sessionId,first.sessionId);
  assert.equal(first.model,'Motor B');
  assert.equal(first.shaftId,'M-03-shaft');
  assert.equal(first.signalRevisionId,a.inputRevisionId);
  assert.equal(first.calibration,null);
  assert.notEqual(first.inputRevisionId,a.inputRevisionId);
  for (const k of ['sampleRate','measuredAt','rpm','sensorId','channels','channelIds','sourceSha256']) assert.deepEqual(first[k],a[k]);
  assert.equal(first.rpm,1500);
  assert.equal((await read('/records/'+a.id+'?inputRevisionId='+a.inputRevisionId)).pointId,a.pointId);
  assert.equal((await read('/analyses/'+before.id)).channels[0].pointId,a.pointId);
  await assert.rejects(post('/analyses',request(a)), {code:'REVISION_CHANGED'});
  const after = await run(first);
  assert.equal(after.status,'SUCCEEDED');
  assert.equal(after.channels[0].pointId,destination.pointId);
  assert.equal(after.series.length, 3);
  for (const [i, series] of after.series.entries()) {
    const oldSignal = await get('series',before.series[i].id);
    assert.ok(oldSignal.values.length>0);
    assert.deepEqual((await get('series',series.id)).values,oldSignal.values);
  }
  assert.ok((await readBrowserFile('/measurement-xlsx/'+a.id)).blob.size>100);
  assert.equal(await (await readBrowserFile('/records/'+a.id+'/original')).blob.text(),csv);
  assert.equal((await move([first],destination)).unchanged,1);
  await move([first],{type:'point',equipmentId:'P-01',pointId:'P01-M2'});
  assert.equal((await record(a.id)).signalRevisionId,a.inputRevisionId);
  assert.equal((await list('signals')).length,count);
  assert.equal((await read('/records/'+a.id+'/history')).items.length,2);
  assert.equal((await read('/records/'+a.id+'/classification-history')).items.length,0);
});

test('folder moves, metadata revisions and unfiling retain the same placement and filter scope', async () => {
  const [a,b] = await samples('folders',2);
  await move([a],folder);
  const filed = await record(a.id);
  assert.equal(filed.inputRevisionId,a.inputRevisionId);
  assert.equal(filed.pointId,a.pointId);
  assert.equal((await move([filed,b],folder)).unchanged,1);
  assert.deepEqual((await read('/records/folder-options')).items,[folder.name]);
  const path = '/records?manage=1&collection='+encodeURIComponent(folder.name);
  assert.equal((await read(path)).total,2);
  assert.deepEqual((await read(path+'&search=folders-0')).selection.map(r=>r.id),[a.id]);
  const revision = await post('/records/'+a.id+'/revisions',{baseRevisionId:filed.inputRevisionId, manifest:{...filed.manifest,rpm:1450}});
  assert.equal(revision.status,'READY');
  const edited = await record(a.id);
  assert.equal(edited.rpm,1450);
  assert.deepEqual(edited.management,filed.management);
  await move([edited],{type:'folder',name:''});
  assert.equal((await read(path)).total,1);
  assert.equal((await read('/records?includeFolders=0&collection=&search=folders-0')).items[0].id,a.id);
});

test('invalid, duplicate, stale, concurrent and unauthorized actions never partially update a batch', async () => {
  const [a,b] = await samples('validation',2);
  const sessions = (await list('sessions')).length;
  await assert.rejects(move([a,b],{...destination,equipmentId:'P-01'}),{code:'INVALID_DESTINATION'});
  await assert.rejects(move([a],{type:'folder',name:'  '}),{code:'INVALID_FOLDER'});
  await assert.rejects(manage('archive',[a,a]),{code:'INVALID_SELECTION'});
  await assert.rejects(manage('purge',[a]),{code:'INVALID_SELECTION'});
  configureWorkspace({...owner,role:'viewer',roles:[]});
  try {
    await assert.rejects(trash([a]),{code:'ACCESS_DENIED'});
    await assert.rejects(move([b],folder),{code:'ACCESS_DENIED'});
  } finally { configureWorkspace(owner); }
  await post('/records/'+b.id+'/classification',{baseRevision:0,manufacturer:'A',model:'B'});
  await assert.rejects(move([a,b],destination),{code:'REVISION_CHANGED'});
  assert.equal((await list('sessions')).length,sessions);
  assert.deepEqual(await record(a.id),a);
  assert.equal((await read('/records/'+a.id+'/history')).items.length,0);
  const races = await Promise.allSettled([manage('archive',[a]),trash([a])]);
  assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(races.find(r=>r.status==='rejected').reason.code,'REVISION_CHANGED');
  assert.equal((await read('/records/'+a.id+'/history')).items.length,1);
  assert.equal((await read('/records/'+b.id+'/classification-history')).items.length,1);
});

test('device-bound measurements and repeat tasks allow filing but prevent changing their point',async () => {
  const [a] = await samples('device',1);
  const [b] = await samples('repeat',1);
  const [c] = await samples('free',1);
  const original = await get('records',a.id);
  const session = await get('sessions',b.sessionId);
  await write([['records',{...original,manifest:{ ...a.manifest, iot:{ packetId:'test' } }}],
    ['sessions',{...session,remeasureId:'task'}]]);
  await assert.rejects(move([c,a],destination),{code:'BOUND_IOT'});
  await assert.rejects(move([c,b],destination),{code:'BOUND_SESSION'});
  assert.deepEqual(await record(c.id),c);
  assert.equal((await move([a,b],folder)).changed,2);
  assert.equal((await record(a.id)).pointId,a.pointId);
  assert.equal((await record(b.id)).pointId,b.pointId);
});

test('backup and restore to fresh storage preserve placement, trash, history, source, and analyze the exact prior signals',async () => {
  const [a] = await samples('backup-xyz',1);
  await move([a],folder);
  await move([await record(a.id)],destination);
  await manage('archive',[await record(a.id)]);
  await trash([await record(a.id)]);
  const saved = await readBrowserFile('/backup/file');
  const form = new FormData();
  form.set('file',saved.blob,saved.name);
  assert.equal((await post('/backup/inspect',form)).conflicts.length,0);
  await new Promise((resolve,reject) => {
    const job = indexedDB.open('full-vibration-trial-1',databaseVersion+1);
    job.onerror = () => reject(job.error);
    job.onsuccess = () => { job.result.close(); resolve(); };
  });
  globalThis.indexedDB = new IDBFactory();
  assert.equal((await read('/overview')).records,0);
  assert.ok((await post('/backup/restore',form)).newRows>0);
  const recovered = await record(a.id);
  assert.equal(recordState(recovered),'trash');
  assert.equal(recovered.management.folder,folder.name);
  assert.equal(recovered.management.priorState,'archived');
  assert.equal(recovered.pointId,destination.pointId);
  assert.equal((await read('/records/'+a.id+'/history')).items.length,4);
  assert.equal(await (await readBrowserFile('/records/'+a.id+'/original')).blob.text(),csv);
  await manage('restore',[recovered]);
  assert.equal(recordState(await record(a.id)),'archived');
  await manage('restore',[await record(a.id)]);
  assert.equal((await run(await record(a.id))).status,'SUCCEEDED');
});
