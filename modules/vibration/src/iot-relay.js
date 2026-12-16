// Only confirmed receipts or identified, reported invalid rows advance the cursor.
// A transport error or missing acknowledgement leaves the packet available for a retry.
const maxLine=4490000;
export const invalidRow=e=>['INVALID_JSON','DEVICE_MISMATCH','PACKET_CONFLICT'].includes(e.message)
  || [400,413,415,422].includes(e.status);

export async function forwardLines(file,cursor,signal,accept,rejectRow) {
  if(file.size<cursor.offset)throw new Error('FILE_TRUNCATED');
  if(file.size===cursor.offset)return 0;
  const bytes=new Uint8Array(await file.slice(cursor.offset,cursor.offset+maxLine+2).arrayBuffer());
  const decode=new TextDecoder('utf-8',{fatal:true});
  let pos=0,count=0,processed=0;
  while(pos<bytes.length && !signal.aborted && processed<50){
    const end=bytes.indexOf(10,pos);
    if(end===-1){
      if(bytes.length-pos>maxLine+1)throw new Error('PAYLOAD_LIMIT');
      break;
    }
    const number=(cursor.line||0)+1;
    try{
      let line,packet;
      try{
        line=decode.decode(bytes.subarray(pos,end)).trim();
        if(line)packet=JSON.parse(line);
      }catch{throw new Error('INVALID_JSON');}
      if(line){
        if(!packet||Array.isArray(packet)||typeof packet!=='object')throw new Error('INVALID_JSON');
        const result=await accept(packet);
        if(!result?.accepted||!result.id)throw new Error('IOT_UNAVAILABLE');
        count++;
      }
    }catch(e){
      if(!rejectRow||!invalidRow(e))throw e;
      await rejectRow(number,e);
    }
    cursor.offset+=end-pos+1;
    cursor.line=number;
    pos=end+1;
    processed++;
  }
  return count;
}
