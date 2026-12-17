import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { axes, counts, conditions, defaults, fleet, frequencies, packet, plotPoints, rate, size, validate, wave } from '../src/virtual/plant.js';
import { analyze, classify, fit } from '../src/virtual/lab.js';

test('virtual entry is distinct, contains no forms or real startup module and forbids external connections',async()=>{
  const html=await readFile(new URL('../virtual.html',import.meta.url),'utf8');
  const live=await readFile(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/name="ibex-environment" content="virtual"/);
  assert.match(html,/connect-src 'none'/);
  assert.match(html,/form-action 'none'/);
  assert.match(html,/src="\/src\/virtual\/main.js"/);
  assert.doesNotMatch(html,/\/src\/main.js|<form/);
  assert.doesNotMatch(live,/ibex-environment/);
});

test('84 assets distributed among 12 groups, coherent tri-axial conditions and deterministic replay',()=>{
  const rows=fleet(), c=defaults();
  assert.equal(rows.length,84);assert.equal(new Set(rows.map(x=>x.id)).size,84);
  assert.equal(Object.keys(counts).length,12);
  for(const [key,count] of Object.entries(counts))assert.equal(rows.filter(x=>x.group===key).length,count);
  assert.equal(rows.find(d=>d.id===c.id).kw,315);
  assert.equal(packet(c).temp,54);
  assert.equal(Object.keys(conditions).length,12);
  const signatures=new Set();
  for(const fault of Object.keys(conditions)){
    const cfg={...c,fault};
    const rms=packet(cfg).rms;
    assert.ok(rms.every(Number.isFinite));
    assert.deepEqual(rms,packet(cfg).rms);
    signatures.add(rms.join(' '));
    if(fault==='sensor'){assert.equal(rms[2],0);assert.throws(()=>analyze(cfg));}
    else assert.equal(validate(cfg),'ok');
    if(fault==='misalignment')assert.ok(rms[2]>rms[0]);
    if(fault==='imbalance')assert.ok(rms[0]>5*packet(c).rms[0]);
  }
  assert.equal(signatures.size,12);
  assert.equal(wave(c).length,size);assert.equal(size/rate,5);
  assert.equal(validate({...c,rpm:0}),'invalid');
  assert.equal(validate({...c,load:Infinity}),'invalid');
});

test('full-length FFT, PSD and waveform match a seeded bearing case and plotted extrema survive',()=>{
  const c={...defaults(),fault:'outer',level:85};
  const r=analyze(c,defaults());
  assert.equal(r.series.length,9);assert.equal(r.baseline.length,3);
  for(const axis of axes){
    const fft=r.series.find(s=>s.channelId===axis&&s.method==='fft');
    assert.equal(fft.step,.2);assert.equal(fft.values.length,size/2+1);
    const peak=r.evidence.find(e=>e.kind==='peak'&&e.channelId===axis);
    assert.ok(Math.abs(peak.frequency-frequencies(c.rpm).BPFO)<=.1);
    const data=plotPoints(fft,12800,200);
    assert.ok(data.y.includes(peak.value));assert.equal(data.x.length,data.y.length);
    const measure=kind=>r.evidence.find(e=>e.kind===kind&&e.channelId===axis).value;
    assert.ok(Math.abs(measure('overall')-measure('waveform_rms'))<.015);
  }
});

test('local supervised experiments use disjoint training and validation samples, reject unsupported classes',async()=>{
  const c={...defaults(),fault:'outer',level:85};
  const trained=await fit(c);
  assert.equal(trained.models.length,3);assert.equal(trained.split.groups,56);
  assert.equal(trained.split.train+trained.split.holdout,56);
  assert.ok(trained.split.holdout>0);
  for(const model of trained.models){
    const votes=await classify(c,trained,model.id);
    assert.equal(votes.length,7);
    assert.ok(Math.abs(votes.reduce((a,b)=>a+b.value,0)-1)<1e-6);
    assert.ok(model.metrics.accuracy>=0&&model.metrics.accuracy<=1);
    assert.equal(await classify({...c,fault:'gear'},trained,model.id),null);
  }
});

test('virtual mode blocks all live client operations and can run the tour with no storage or network',async()=>{
  globalThis.location={search:'?lang=en&theme=dark'};
  globalThis.document={querySelector:()=>({content:'virtual'}),createElement:()=>({})};
  let attempted=0;
  globalThis.fetch=()=>{attempted++;throw Error('forbidden');};
  for(const name of ['localStorage','sessionStorage','indexedDB']){
    Object.defineProperty(globalThis,name,{configurable:true,get(){attempted++;throw Error(name);}});
  }
  const live=await import('../src/client.js');
  assert.equal(live.prefs.theme,'dark');assert.equal(live.prefs.lang,'en');
  assert.equal(await live.loadAccount(),null);
  await live.savePreferences({theme:'light'});
  await assert.rejects(live.api('/records'),/cannot access live/);
  await assert.rejects(live.readFile('/records'),/cannot access live/);
  await assert.rejects(live.downloadFile('/records'),/cannot access live/);
  const {configureWorkspace}=await import('../src/preview/store.js');
  assert.throws(()=>configureWorkspace({}),/cannot access live/);
  const m=await import('../src/virtual/session.js');
  const {sim}=m;
  assert.equal(sim.records.length,1);
  sim.run=false;m.tick();assert.equal(sim.elapsed,120);
  for(const speed of [1,5,10,60]){
    const before=sim.elapsed;sim.run=true;sim.speed=speed;m.tick();assert.equal(sim.elapsed,before+speed);
  }
  m.toggleSensor();assert.equal(m.quality.value,'offline');assert.equal(m.capture(),undefined);
  m.openRecord(sim.records[0]);assert.equal(m.available.value,true);
  sim.source='healthy';assert.equal(m.quality.value,'ok');
  assert.ok(m.capture());m.toggleSensor();
  m.configure({fault:'sensor'});assert.equal(m.quality.value,'flat');assert.equal(m.capture(),undefined);
  assert.equal(m.health.value,'missing');
  m.restore();
  assert.equal(m.steps.length,10);
  for(let n=0;n<m.steps.length;n++){
    assert.ok(m.stage(n).startsWith('/'));
    if(n===5)assert.equal(m.subject.value.fault,'healthy');
    if(n===6)assert.equal(m.health.value,'warning');
  }
  assert.equal(m.subject.value.fault,'outer');
  assert.equal(sim.records.length,3);
  m.stage(7);assert.equal(sim.records.length,3);
  const fixed=JSON.stringify(m.subject.value);
  sim.selectedBearing=2;
  assert.equal(JSON.stringify(m.subject.value),fixed);
  sim.role='operator';m.decide('approved','');assert.equal(m.saved.value.decision,'pending');
  sim.role='expert';m.decide('approved','checked');m.decide('returned','again');
  assert.equal(m.saved.value.decision,'approved');assert.equal(m.saved.value.note,'checked');
  m.configure({fault:'gear',rpm:1200});assert.equal(JSON.stringify(sim.records[0].config),fixed);
  sim.role='observer';assert.equal(m.capture(),undefined);
  let terminated=false;
  globalThis.Worker=class{postMessage(){globalThis.pending=this;}terminate(){terminated=true;}};
  m.compute();assert.ok(m.busy.analysis);
  m.restore();
  globalThis.pending.onmessage({data:{stale:true}});
  assert.ok(terminated);assert.equal(m.dsp.value,null);assert.equal(m.busy.analysis,false);
  assert.equal(sim.records.length,1);assert.equal(sim.assets.length,84);
  assert.equal(sim.tour,-1);assert.equal(sim.config.fault,'healthy');
  assert.equal(attempted,0);
});

test('Flowsheet • Virtual freezes the selected sample, stays offline and reopens the same analysis',async()=>{
  let calls=0,workers=0;
  globalThis.location={search:'?lang=en&theme=dark'};
  globalThis.document={querySelector:()=>({content:'virtual'}),createElement:()=>({})};
  globalThis.fetch=()=>{calls++;throw Error('network');};
  globalThis.Worker=class{
    postMessage({c,baseline}){workers++;setTimeout(()=>this.onmessage({data:analyze(c,baseline)}),5);}
    terminate(){}
  };
  const m=await import('../src/virtual/session.js');
  const {flowSource:f}=await import('../src/virtual/flow.js');
  m.restore();m.configure({fault:'outer'});m.tick();
  assert.ok(f.summary().online);assert.equal(f.sensors()[0].code,'V-MOT-01');
  const current=f.page({kind:'waveform'}).rows[0];
  const sample=f.preview(current);
  for(let i=0;i<3;i++)assert.deepEqual(sample[i],wave(current.config,i).slice(0,2048));
  m.tick();m.tick();
  const stages=[];
  assert.equal(await f.run(current,['Y','Z'],s=>stages.push(s)),'/analysis');
  assert.deepEqual(stages,['input','quality','measurements','analysis']);
  assert.equal(m.saved.value.sec,current.sec);assert.equal(m.saved.value.config.seed,current.config.seed);
  assert.equal(m.sim.records.length,2);
  const latest=f.latest(),dsp=m.dsp.value;
  assert.equal(latest.channels,'Y · Z');assert.equal(workers,1);
  assert.deepEqual(new Set(dsp.series.map(s=>s.method)),new Set(['fft','waveform','psd']));
  m.follow();assert.equal(m.dsp.value,null);
  assert.equal(f.reopen(latest),'/analysis');assert.equal(m.dsp.value,dsp);
  await f.run(f.page({kind:'waveform'}).rows.find(r=>r.id===latest.id),['X'],()=>{});
  assert.equal(m.sim.records.length,2);assert.equal(workers,1);
  m.configure({fault:'sensor'});assert.equal(f.summary().online,0);
  await assert.rejects(f.run(f.page({kind:'waveform'}).rows[0],['Y'],()=>{}));
  m.toggleSensor();assert.equal(f.summary().online,0);
  assert.ok(f.page({kind:'waveform'}).rows.every(r=>!r.current));
  await assert.rejects(f.run(f.page({kind:'trend'}).rows[0],['X'],()=>{}));
  m.sim.role='observer';assert.equal(f.canRun(),false);
  await assert.rejects(f.run(current,['X'],()=>{}));
  m.restore();assert.equal(f.latest(),null);
  assert.equal(calls,0);
});
