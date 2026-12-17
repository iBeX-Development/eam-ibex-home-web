import { withoutFields } from './metadata.js';
import { assessmentPlan, scopeIssue } from './standard-assessment.js';
import { canonicalJson } from './input-validation.js';
import { list } from './store.js';
import { verifyDecision } from './standard-workflow.js';

export const scopeMismatch=()=>scopeIssue('Суваг, дүрэм бүрийн тохирох RMS нотолгоог бүрэн хянана уу.',
  'Review all applicable RMS evidence for every channel and rule.','STANDARD_SCOPE_MISMATCH');
const changed=()=>scopeIssue('Дүрэм эсвэл нотолгоо өөрчлөгдсөн. Дахин шалгана уу.',
  'Rules or evidence changed. Recheck the assessment.','STANDARD_REVIEW_REQUIRED');

export function buildAssessment(runs,linked,refs,at) {
  const evidenceIds=new Set(linked.map(x=>x.row.id));
  const plan=assessmentPlan(runs,refs,[...evidenceIds],at);
  const lines=plan.lines.map(({run,channel,ref,rows,issue,outcome})=>({
    runId:run.id,channelId:channel.id,assetId:channel.equipmentId,pointId:channel.pointId,
    label:[channel.equipmentLocation,channel.equipmentCode,channel.pointCode,channel.axis,channel.name].filter(Boolean).join(' · '),
    issue,outcome:outcome||'not_assessed',refId:ref?.id??null,
    ...(ref?{code:ref.code,edition:ref.edition,clause:ref.clause,version:ref.version,
      limit:ref.applicability.limit,unit:ref.applicability.unit,startHz:ref.applicability.startHz,endHz:ref.applicability.endHz}:{}),
    values:rows?.map(r=>({id:r.id,value:r.value,method:r.method}))??[],
  }));
  const used=refs.filter(ref=>lines.some(line=>line.refId===ref.id));
  const references=used.map(ref=>withoutFields(ref,'history','key','rights'));
  const ids=[...new Set(lines.flatMap(l=>l.values.map(v=>v.id)))];
  const multiple=references.length!==1;
  const first=references[0];
  const passed=lines.filter(l=>l.outcome==='meets').length;
  const failed=lines.filter(l=>l.outcome==='fails').length;
  return {schema:2,automatic:true,complete:plan.complete,outcome:plan.outcome,
    lines,evidenceIds:ids,references,
    source:multiple?references.map(r=>r.code+' · '+r.edition+' · v'+r.version).join(', '):[first.code,first.edition,first.title].join(' · '),
    clause:multiple?[...new Set(references.map(r=>r.clause))].join(', '):first.clause,
    scope:lines.map(l=>l.label).filter((v,i,l)=>l.indexOf(v)===i).join(' | '),
    comparison:!plan.complete?'—':'RMS ≤ '+(lines.length===1?lines[0].limit+' '+lines[0].unit:'L')+' · '+passed+'/'+lines.length+' · RMS > L · '+failed+'/'+lines.length,
  };
}

export async function previewAssessment(runs,links) {
  const refs=(await list('standards')).filter(r=>r.status==='active' && r.applicability);
  return buildAssessment(runs,links.flatMap(l=>l.evidence),refs);
}
export async function checkedAssessment(request,runs,links,{approval=false}={}) {
  const result=await previewAssessment(runs,links);
  if(!result.complete) throw scopeMismatch();
  if(request.outcome!==result.outcome) throw scopeIssue('Үнэлгээний дүн тооцоотой зөрлөө.',
    'The selected outcome conflicts with the RMS results.','STANDARD_OUTCOME_MISMATCH');
  if(!Array.isArray(request.evidenceIds)||canonicalJson([...request.evidenceIds].sort())!==canonicalJson([...result.evidenceIds].sort())) throw scopeMismatch();
  if(request.referenceId && (result.references.length!==1 || result.references[0].id!==request.referenceId))throw scopeMismatch();
  if(request.automatic && canonicalJson(request.lines)!==canonicalJson(result.lines))throw changed();
  if(approval && (!request.automatic || canonicalJson(request.references)!==canonicalJson(result.references)))throw changed();
  if(approval)for (const ref of result.references) {
    const decision=await verifyDecision(ref);
    if(canonicalJson(decision)!==canonicalJson(ref.approval))throw changed();
  }
  return result;
}
export function checkFrozen(assessment,runs,linked) {
  const saved=buildAssessment(runs,linked,assessment.references,assessment.recordedAt);
  if(!saved.complete || saved.outcome!==assessment.outcome || canonicalJson(saved.lines)!==canonicalJson(assessment.lines))throw changed();
}
