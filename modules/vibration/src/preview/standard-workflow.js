import { modulePath } from '../module-paths.js';
import { standardPacket } from '../standard-packet.js';
import { catalog } from '../measurement-points.js';
import { equipmentPoints } from './equipment-registry.js';
import { axes, norm, place } from './equipment.js';
import { operatingModeKey } from './migration-format.js';
import { assessmentScope, metricNames, overlaps, ruleKey, scopeIssue, validPeriod, validatePeriod } from './standard-assessment.js';
import { auditEntry, get, list, write, workspaceActor } from './store.js';

const denied=()=>scopeIssue('Дүрмийг өөр эрхтэй шинжээч хянаж батална.','Approval from a different authorized reviewer is required.','INDEPENDENT_REVIEW_REQUIRED');
const mismatch=()=>scopeIssue('Дүрмийн үндсэн мэдээлэл тоон нөхцөлтэй зөрсөн байна.','Rule metadata contradicts its numeric scope.');
export async function reviewService(data) {
  const response=await fetch(modulePath('/api/account/standard-reviews'),{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),
  });
  const value=await response.json().catch(()=>null);
  if (!response.ok || !value || value.code) {
    if (value?.code==='INDEPENDENT_REVIEW_REQUIRED') throw denied();
    throw scopeIssue('Хяналтын хүсэлтийг баталгаажуулж чадсангүй. Эрх, холболт, шийдвэрийн төлөвийг нягтална уу.',
      'Cannot verify the review. Check access, connection and decision status.',value?.code||'REVIEW_UNAVAILABLE');
  }
  return value;
}
export async function bindScope(entry) {
  const a=assessmentScope(entry.applicability);
  if(!a) return null;
  const asset=catalog.find(r=>r.id===a.equipmentId)??await get('equipment',a.equipmentId);
  const point=asset && (await equipmentPoints(asset.id)).find(r=>r.id===a.pointId);
  if(!asset || !point || !axes.includes(a.axis) || norm(a.equipment)!==norm(asset.code) || norm(a.point)!==norm(point.code) ||
     (a.equipmentLocation && norm(a.equipmentLocation)!==norm(place(asset)))) {
    throw scopeIssue('Байршил, төхөөрөмж, цэг, сувгийн чиглэлийг дахин сонгоно уу.','Reselect site, asset, point and channel direction.');
  }
  const band=a.startHz+'–'+a.endHz+' Hz';
  if (norm(entry.equipment)!==norm(asset.code) || norm(entry.unit)!==norm(a.unit) ||
      norm(operatingModeKey(entry.regime))!==norm(operatingModeKey(a.regime)) ||
      ![a.quantity,...metricNames[a.quantity]].some(k=>norm(k)===norm(entry.metric)) ||
      (entry.band && entry.band!==band)) throw mismatch();
  Object.assign(entry,{metric:a.quantity,unit:a.unit,equipment:asset.code,regime:a.regime,band});
  return {...a,equipment:asset.code,equipmentLocation:place(asset),point:point.code};
}
export function ensureNoConflict(current, all) {
  const active=all.filter(other=>other.status==='active' && other.id!==current.id && overlaps(current,other));
  if (active.some(other=>other.id!==current.replacesId || current.key!==other.key) ||
    (current.replacesId && !active.some(other=>other.id===current.replacesId))) {
    throw scopeIssue('Ижил нөхцөлтэй идэвхтэй дүрэм байна. Орлуулах хувилбарыг сонгох эсвэл хамрах нөхцөлийг засна уу.',
      'Resolve overlapping rules or explicitly select the active revision to replace.','STANDARD_CONFLICT');
  }
  return active;
}
export async function verifyDecision(row) {
  if(!row?.reviewId || row.createdById!==workspaceActor().actorId || !row.reviewerId ||
     row.createdById===row.reviewerId) throw denied();
  const receipt=await reviewService({action:'check',id:row.reviewId,packet:standardPacket(row)});
  if(receipt.reviewer!==row.reviewerId || receipt.id!==row.reviewId || receipt.status!=='approved' || !receipt.at) throw denied();
  return receipt;
}
export async function changeStandard(current,body) {
  const {actorId,actor}=workspaceActor(),time=new Date().toISOString(),status=body.status;
  const next={...current,status,updatedAt:time};
  const history={status,time,actorId,actor};
  const changes=[];
  if (status==='review'||status==='active') {
    validatePeriod(current);
    if(status==='active'&&!validPeriod(current)) throw scopeIssue('Дүрмийн хүчинтэй хугацааг шалгана уу.','The rule is outside its validity window.');
    if (current.createdById!==actorId || current.schema!==2) throw scopeIssue(
      'Хуучин бүртгэлээс шинэ ноорог үүсгэж дахин хянуулна уу.','Create a new draft and request a fresh review.','STANDARD_REVIEW_REQUIRED');
    if (ruleKey(current)!==current.key || JSON.stringify(await bindScope({...current}))!==JSON.stringify(current.applicability)) throw mismatch();
    const replaced=ensureNoConflict(current,await list('standards'));
    if (status==='review') {
      if (!body.reviewer || body.reviewer===actorId) throw denied();
      const task=await reviewService({action:'submit',reviewer:body.reviewer,packet:standardPacket(current)});
      if (!task.id || task.reviewer!==body.reviewer || task.status!=='review') throw denied();
      next.reviewId=task.id;next.reviewerId=task.reviewer;
      history.reviewer=task.reviewer;history.reviewId=task.id;
    } else {
      next.approval=await verifyDecision(current);
      history.approval=next.approval;
      for(const old of replaced) {
        changes.push(['standards',{...old,status:'archived',updatedAt:time,
          history:[...old.history,{status:'archived',time,actorId,actor,replacedBy:next.id}]}],auditEntry('standards.archived',old.id));
      }
    }
  } else if(status==='draft' && current.reviewId) {
    const decision=await reviewService({action:'check',id:current.reviewId,packet:standardPacket(current)});
    if(decision.status==='review') await reviewService({action:'withdraw',id:current.reviewId});
    history.decision=decision;
    delete next.reviewId;delete next.reviewerId;
  }
  next.history=[...current.history,history];
  await write([['standards',next],auditEntry('standards.'+status,next.id),...changes]);
  return next;
}
