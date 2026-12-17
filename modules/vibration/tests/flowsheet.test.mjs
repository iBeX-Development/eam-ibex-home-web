import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawFlowsheet } from '../src/flowsheet-layout.js';
import { workflowDetails } from '../src/workflow-details.js';

const box = (left, top, width, height) => ({
  left, top, width, right: left + width, bottom: top + height, x: left + width / 2, y: top + height / 2,
});

test('the AI branch enters the report separately from review and standards on desktop', () => {
  const positions = { ai: box(880, 68, 155, 121), review: box(880, 253, 155, 138),
    report: box(1090, 253, 155, 138), standards: box(1090, 68, 155, 121) };
  const links = drawFlowsheet(positions, 620, false);
  const intoAi = links.find(link => link.to === 'ai');
  const fromAi = links.find(link => link.from === 'ai');
  assert.match(intoAi.path, /^M 957.5 253 L 957.5 192$/);
  assert.match(fromAi.path, /L 1119\.45 250$/);
  assert.notEqual(fromAi.path, links.find(link => link.from === 'standards').path);
  assert.equal(intoAi.motion.duration, fromAi.motion.duration);
  assert.notEqual(intoAi.motion.starts[0], fromAi.motion.starts[0]);
  assert.ok(workflowDetails.review.some(stage => stage.branches?.some(branch => branch.flow === 'ai')));
  assert.equal(workflowDetails.ai.at(-1).flow, 'report');
});

test('on a compact board the optional AI branch has clear lanes and a connected report bypass', () => {
  const { review, ai, report } = { review: box(32, 482, 270, 77), ai: box(32, 582, 270, 77), report: box(32, 682, 270, 77) };
  const links = drawFlowsheet({ review, ai, report }, 970, true);
  const [direct, intoAi, fromAi] = links;
  assert.match(direct.path, /316/);
  assert.match(intoAi.path, /^M 167 559 L 167 579$/);
  assert.match(fromAi.path, /^M 167 659 L 167 679$/);
  assert.equal(intoAi.captionAnchor, 'start');
});

test('sensor workflow enters quality through the shared input on wide and compact screens',()=>{
  for(const vertical of [true,false]){
    const equipment=box(20,100,140,100),iot=vertical?box(20,240,140,100):box(210,100,140,100);
    const input=box(20,390,140,100),quality=vertical?box(20,520,140,100):box(210,390,140,100);
    const links=drawFlowsheet({equipment,iot,input,quality},900,vertical);
    for(const [from,to] of [['equipment','iot'],['iot','input'],['input','quality']]){
      const link=links.find(item=>item.from===from && item.to===to);
      assert.ok(link?.motion.duration);
      assert.ok(!link.path.includes('NaN'));
    }
    assert.ok(!links.some(l=>l.from==='equipment'&&l.to==='input'||l.from==='iot'&&l.to==='quality'));
  }
  assert.equal(workflowDetails.iot.at(-1).flow,'input');
  assert.ok(workflowDetails.equipment.some(s=>s.branches?.some(b=>b.flow==='iot')));
});

test('overview, training and directory preserve the two IoT routes in both languages', async()=>{
  const {workflowLinks,trainingPositions,inPathway}=await import('../src/flowsheet-layout.js');
  assert.equal(workflowLinks.length,30);
  assert.ok(workflowLinks.some(link=>link.from==='standards' && link.to==='analysis'));
  assert.equal(new Set(workflowLinks.map(l=>l.from+'-'+l.to)).size,30);
  for(const edge of workflowLinks) {
    assert.ok(workflowDetails[edge.from] && workflowDetails[edge.to]);
    assert.ok(inPathway(edge,'links'));
    if(edge.label)assert.ok(edge.label[0] && edge.label[1]);
  }
  for(const width of [390,768,1120,1121,1440]){
    const vertical=width<=1120, w=vertical?width-120:(width-300)/4;
    const positions=Object.fromEntries(Object.entries(trainingPositions).map(([id,[r,c]],i)=>
      [id,vertical?box(60,90+152*i,w,126):box(50+(w+60)*(c-1),92+(r-1)*230,w,150)]));
    const edges=drawFlowsheet(positions,vertical?1350:582,vertical,'training');
    assert.equal(edges.length,9);
    assert.equal(edges.find(l=>l.route==='correction').label[0],'Засвар шаардлагатай');
    const routes=edges.map(l=>l.from+'-'+l.to);
    for(const key of ['equipment-iot','iot-input','input-quality','quality-measurements','measurements-datasets',
      'iot-monitoring','datasets-ai','datasets-monitoring','quality-input']) assert.ok(routes.includes(key),key);
    assert.ok(!routes.includes('iot-datasets'));
    for(const link of edges){
      assert.doesNotMatch(link.path,/NaN|Infinity|undefined/);
      assert.ok(!link.caption || link.label.every(text=>text.length));
      assert.ok(link.motion.duration);
    }
    const review=drawFlowsheet({...positions,review:box(30,800,200,100),analysis:box(30,670,200,100)},1400,vertical,'review');
    assert.ok(review.some(l=>l.route==='amend'));
    assert.ok(review.some(l=>l.route==='remeasure'));
  }
});
