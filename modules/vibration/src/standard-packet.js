// Only the published rule and an attachment fingerprint travel to the named reviewer.
// No uploaded file, measurement, licence note or signal is included.
const pick=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj[k]??null]));
export function standardPacket(r) {
  return {
    ...pick(r,['id','version','publisher','code','title','edition','clause','metric','unit','equipment','regime','band','rule','url','replacesId','createdById','validFrom','validThrough']),
    attachmentSha256:r.attachment?.sha256 ?? r.attachmentSha256 ?? null,
    applicability:r.applicability ? pick(r.applicability,[
      'schema','equipmentId','equipmentLocation','equipment','pointId','point','axis','regime','quantity','unit',
      'startHz','endHz','limit','rpmMode','rpmMin','rpmMax','loadMode','loadMin','loadMax','loadCondition',
    ]) : null,
  };
}
export const samePacket=(a,b)=>JSON.stringify(standardPacket(a))===JSON.stringify(standardPacket(b));
