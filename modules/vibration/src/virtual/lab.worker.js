import { analyze, fit, classify } from './lab.js';
let trained, profile;
self.onmessage=async ({data:{task,c,algorithm,baseline}})=>{
  try{
    if(task==='analysis'){
      const result=analyze(c,baseline);
      const buffers=new Set([...result.series,...result.baseline||[]].flatMap(s=>[s.axis?.buffer,s.values.buffer]).filter(Boolean));
      self.postMessage(result,[...buffers]);
    }else{
      const key=[c.id,c.rpm,c.load,c.bearing].join('/');
      if(task==='train'||key!==profile){ trained=await fit(c);profile=key; }
      const scores=await classify(c,trained,algorithm);
      self.postMessage({scores,algorithm,split:trained.split,models:trained.models.map(({id,metrics})=>({id,metrics}))});
    }
  }catch(error){ self.postMessage({error:String(error.message)}); }
};
