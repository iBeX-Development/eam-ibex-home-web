import { workspaceMembers,workspaceProfile } from './workspace.js';
import { standardPacket } from '../src/standard-packet.js';

const fail=(json,code,status=403)=>json({code},status);
const first=async stmt=>(await stmt.all()).results[0];
const describe=async userId=>(await workspaceProfile({userId},{})).workspaceId;
const named=async member=>({id:await describe(member.id),name:member.name||member.role});
const date=()=>new Date().toISOString();
function safePacket(row) {
  const record=standardPacket(row);
  if (!record.id || !record.title || !record.code || !record.clause || !record.edition ||
      !Number.isSafeInteger(record.version) || record.version<1 || (!record.attachmentSha256 && !record.url)) return null;
  if (record.url) {
    try { const u=new URL(record.url); if(!['http:','https:'].includes(u.protocol) || u.username || u.password) return null; }
    catch { return null; }
  }
  const {applicability,...header}=record;
  if (Object.values({...header,...applicability}).some(x=>x!==null && typeof x!=='string' && !Number.isFinite(x))) return null;
  return JSON.stringify(record);
}
export async function standardReviews(request,env,user,access,json) {
  if (!access.roles.includes('analyst')) return fail(json,'ACCESS_DENIED');
  if (request.method!=='POST'||!request.headers.get('content-type')?.startsWith('application/json')) return fail(json,'INVALID_REVIEW',400);
  const text=await request.text();
  if (text.length>18000) return fail(json,'INVALID_REVIEW',413);
  let body;
  try {body=JSON.parse(text);} catch {return fail(json,'INVALID_REVIEW',400);}
  const {action,id}=body??{};
  const uid=user.userId,db=env.PROFILE_DB;
  const admin=access.roles.includes('admin');
  const eligible=async ()=>(await workspaceMembers(db)).filter(m=>m.id!==uid && ['admin','analyst'].includes(m.role));
  const query='SELECT * FROM vibration_standard_reviews ';
  if(action==='list') {
    const {results}=await db.prepare(query+"WHERE reviewer=? AND status='review' ORDER BY created_at DESC LIMIT 100").bind(uid).all();
    return json({reviewers:admin?await Promise.all((await eligible()).map(named)):[],
      items:await Promise.all(results.map(async row=>({id:row.id,author:await describe(row.author),
        createdAt:row.created_at,packet:JSON.parse(row.packet)})))});
  }
  if(action==='submit' && admin) {
    const packet=body.packet && safePacket(body.packet);
    if(!packet || body.packet.createdById!==await describe(uid)) return fail(json,'INVALID_REVIEW',422);
    const members=await eligible();
    const ids=await Promise.all(members.map(m=>describe(m.id)));
    const target=members[ids.indexOf(body.reviewer)];
    if(!target || uid===target.id) return fail(json,'INDEPENDENT_REVIEW_REQUIRED');
    const task=crypto.randomUUID();
    await db.prepare("INSERT INTO vibration_standard_reviews (id,author,reviewer,packet,status,note,created_at) VALUES (?,?,?,?,'review','',?)")
      .bind(task,uid,target.id,packet,date()).run();
    return json({id:task,reviewer:body.reviewer,status:'review'});
  }
  if(typeof id!=='string'||id.length>100) return fail(json,'INVALID_REVIEW',422);
  if(action==='check' && admin) {
    const row=await first(db.prepare(query+"WHERE id=? AND author=?").bind(id,uid));
    if(!row || row.author===row.reviewer || row.packet!==safePacket(body.packet??{})) return fail(json,'INVALID_REVIEW',409);
    return json({id,status:row.status,reviewer:await describe(row.reviewer),note:row.note,at:row.decided_at});
  }
  const withdrawing=action==='withdraw' && admin;
  if(withdrawing || ['approve','return'].includes(action)) {
    const note=typeof body.note==='string'?body.note.trim().slice(0,500):'';
    if(!withdrawing && !note) return fail(json,'NOTE_REQUIRED',422);
    const status=withdrawing?'withdrawn':action==='approve'?'approved':'returned';
    const match=withdrawing?'author=?':'reviewer=?';
    const changed=await db.prepare("UPDATE vibration_standard_reviews SET status=?,note=?,decided_at=? WHERE id=? AND "+match+" AND author<>reviewer AND status='review'")
      .bind(status,note,date(),id,uid).run();
    if(!changed.meta?.changes) return fail(json,'REVIEW_CHANGED',409);
    return json({id,status});
  }
  return fail(json,'ACCESS_DENIED');
}
