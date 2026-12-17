import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matching,plot,previewData,usable,validAxes} from '../src/flow/model.js';

test('Flowsheet • cascading filters keep equal asset codes at different sites distinct',()=>{
  const rows=[{site:'North',area:'Crusher',code:'M-01',sensor:'F-02',equipment:'M-01',point:'B'},
    {site:'South',area:'Crusher',code:'M-01',sensor:'F-03',equipment:'M-01',point:'B'}];
  assert.equal(matching(rows,'m-01',{}).length,2);
  assert.deepEqual(matching(rows,' f-03 ',{site:'South',point:'B'}),[rows[1]]);
  assert.deepEqual(matching(rows,'f-03',{site:'North'}),[]);
  assert.deepEqual(matching(rows,'',{site:'North',point:'X'},2),[rows[0]]);
});

test('Flowsheet • no FFT for summary metrics, unknown timing or missing units',()=>{
  const ok={kind:'waveform',status:'limited',unit:'m/s²',fs:25600,frames:128000};
  assert.equal(usable(ok),true);
  for(const patch of [{kind:'trend'},{status:'review'},{status:undefined},{fs:0},{fs:NaN},{unit:''},{frames:10},{frames:3.2}])
    assert.equal(usable({...ok,...patch}),false);
  assert.deepEqual(validAxes(['Z','X']),['X','Z']);
  for(const invalid of [[],['RMS'],['Y','Y'],null])assert.throws(()=>validAxes(invalid),/AXIS_INVALID/);
});

test('Flowsheet • integer and float XYZ previews preserve order, scale and sign, and bound sample memory',()=>{
  for(const [format,Type] of [['i16le',Int16Array],['f32le',Float32Array]]){
    const frames=2560,raw=Type.from({length:frames*3},(_,i)=>[2,-5,6][i%3]);
    const w={format,frames,gain:.25},preview=previewData(raw.buffer,w);
    assert.deepEqual(preview.map(p=>p[23]),[.5,-1.25,1.5]);
    assert.equal(preview[0].length,2048);
    const lines=plot(preview,['X','Z']);
    assert.deepEqual(lines.map(l=>l.axis),['X','Z']);
    assert.ok(!lines.some(l=>/NaN|Infinity/.test(l.points)));
    assert.deepEqual(plot(preview,[]),[]);
    assert.throws(()=>previewData(raw.buffer.slice(1),w),/WAVE_LENGTH/);
    if(format==='f32le'){raw[2]=NaN;assert.throws(()=>previewData(raw.buffer,w),/WAVE_INVALID/);}
  }
});
