import { sourceIndex } from './research.js';
import { modelKey, types } from '../equipment.js';

// Mobile models use the existing VEH registration schema. The catalogue keeps
// their three mining groups distinct without changing any workspace type IDs.
export const miningGroups = [
  ['TRK','Автосамосвал','Haul truck'], ['EXC','Экскаватор','Excavator'], ['LDR','Ачигч','Loader'],
  ...['MOT','GEN','CRS','MIL','SCR','CNV','GRB','CMP','HPU'].map(code => {
    const type=types.find(row=>row.id===code);
    return [type.id,type.mn,type.en];
  })
].map(([id,mn,en])=>({id,mn,en,categoryCode:['TRK','EXC','LDR'].includes(id)?'VEH':id}));

const groups=new Map(miningGroups.map(group=>[group.id,group]));
export const miningGroup=model=>groups.get(model?.mining?.group);
export const modelSearchTerms=model=>{
  const group=miningGroup(model);
  if(!group)return '';
  return [group.mn,group.en,group.id,...(model.mining.aliases||[]),
    ...(model.mining.sources||[]),...(model.mining.drives||[]),...(model.mining.bearings||[]).map(b=>b.code),
    model.mining.designation,model.mining.sourceId,model.mining.source.publisher,model.mining.reference?.['Хөдөлгүүрийн лавлагаа'],
    model.mining.reference?.['Хөдөлгүүр'],model.model.replace(/[\s\-]+/g,'')].join(' ');
};

// Inspection values are kept separate from the technical defaults that can
// flow into a new registration or a batch. No retroactive changes to assets.
function applyDecisions(row,review){
  const options=(...pairs)=>{row.options=pairs.map(([key,value,ref])=>({[key]:value,'Эх':ref}));};
  if(review?.action==='rename'){
    row.aliases=[...(row.aliases||[]),row.model];
    row.model=review.proposed;
  }
  if(review?.action==='check'&&row.reference)delete row.reference[review.field];
  if(review?.action!=='variant')return;
  const kw='Чадал, кВт', load='Даац, т';
  switch(row.model){
    case 'R 9800 G6':case 'R 9400 G6':case 'R 9600 G8':{
      const variants={
        'R 9800 G6':[[2984,'X60 · 2 × D9812 · 1800 rpm'],[3000,'Z12 · D9812 · 1500 rpm']],
        'R 9400 G6':[[1250,'LB6 · D9812 · 1800 rpm'],[1350,'BR1 · D9812 · 1500 rpm'],[1250,'BR1 · QSK50 · 1800 rpm']],
        'R 9600 G8':[[2500,'LB7 · 2 × D9812 · 1800 rpm'],[2700,'BR2 · 2 × D9812'],[2500,'BR2 · 2 × QSK50 · 1800 rpm']]
      };
      delete row.specs.kw;options(...variants[row.model].map(([v,s])=>[kw,v,s]));break;
    }
    case 'MS 2050X3':case 'MS 1540X4':case 'MS 1650X4':
      delete row.specs.kw;options([kw,22,'S10'],[kw,18.5,'D1']);break;
    case 'Scooptram ST18 S':case 'Scooptram ST7':case 'Scooptram ST7LP':{
      delete row.specs.load;
      const large=row.model.endsWith('18 S');
      const choices=[[load,large?17.5:6.8,review.src]];
      if(!row.model.endsWith('LP'))choices.push([load,large?15.2:5.9,review.src+' · EOD']);
      options(...choices);break;
    }
    case 'IsaMill M5000':
      delete row.reference['Чадлын сонголт, кВт'];
      options([kw,1120,'M30'],[kw,1200,'D3'],[kw,1500,'M30 / D3']);break;
    case 'SK 6207':delete row.reference['Гаралтын дээд момент, Н·м'];break;
    case 'EX8000-7 FCO':delete row.reference;break;
    case 'CT80':delete row.reference['Асгах дээд өндөр, м'];break;
    default: if(review.field==='Ашиглалтын жин')delete row.reference['Ажлын жин, т'];
  }
}

let cache;
const aliases=new Map();
export const catalogueKey = item=>aliases.get(modelKey(item))??modelKey(item);
async function loadCatalogue(){
  const [{default:data},{default:extra},{default:directory},sources]=await Promise.all([
    import('./catalogue-v1.json',{with:{type:'json'}}),
    import('./data/additions.json',{with:{type:'json'}}),
    import('./data/directory.json',{with:{type:'json'}}),sourceIndex()
  ]);
  const byKey=new Map();
  for(const input of [...data.models,...extra]){
    const row=structuredClone(input);
    const info=directory[row.id];
    applyDecisions(row,info.review);
    const {id,manufacturer,model,subtype,specs,...details}=row;
    const source=data.sources[row.sourceId]??sources[row.sourceId];
    const entry={
      id:'mining:'+id,version:2,builtin:true,manufacturer,model,subtype,
      categoryCode:groups.get(row.group).categoryCode,specs,points:[],
      source:source.publisher+' · '+source.title,
      mining:{...details,...info,id,source,asOf:sources[row.sourceId].date,
        designation:model,maker:manufacturer,locator:row.locator||row.sourceId+' · '+model}
    };
    if(info.review?.action==='rename'){
      aliases.set(modelKey({...entry,model:input.model}),modelKey(entry));
    }
    if(byKey.has(modelKey(entry)))throw new Error('Duplicate mining model '+model);
    byKey.set(modelKey(entry),entry);
  }
  return byKey;
}

async function baseline(){
  cache??=loadCatalogue().catch(error=>{cache=undefined;throw error;});
  return cache;
}

export async function hasMiningModel(key){
  const models=await baseline();
  return models.has(aliases.get(key)??key);
}

// Read-only baseline shared by the UI and batch import. No seed writes to the
// workspace, no changes to backup content. Local versions retain their identity.
export async function withMiningModels(saved){
  const catalogue=await baseline();
  const merged=new Map(catalogue);
  for(const model of saved){
    const canonical=catalogueKey(model);
    // A saved local model keeps its own ID and spelling, including legacy names.
    const match=catalogue.get(canonical);
    if(merged.get(canonical)?.builtin)merged.delete(canonical);
    merged.set(modelKey(model),match?{...model,mining:match.mining}:model);
  }
  return structuredClone([...merged.values()]);
}

// Only the selected operating point is copied. Do not promote limits or ranges
// from a reference table to nominal ratings or measured shaft speeds.
export function optionSpecs(option){
  const values={};
  for(const [field,key] of [['Даац, т','load'],['Чадал, кВт','kw'],['Даралт, бар','pressure'],['FAD, м³/ц','flow']]){
    if(Number.isFinite(option[field]))values[key]=option[field];
  }
  if(Number.isFinite(option['Агаарын зарцуулалт, м³/мин']))values.flow=+(option['Агаарын зарцуулалт, м³/мин']*60).toFixed(6);
  if(Number.isFinite(option['Зарцуулалт, л/мин']))values.flow=+(option['Зарцуулалт, л/мин']*0.06).toFixed(6);
  return values;
}
