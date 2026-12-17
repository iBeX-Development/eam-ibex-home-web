<script setup>
import {computed,ref,shallowRef,watch} from 'vue';
import {Check,ExternalLink,BookOpen,Settings2} from '@lucide/vue';
import {t} from '../client.js';
import {matchesText,specFields} from '../preview/equipment.js';
import {miningEnglish} from '../preview/mining/labels.js';
import {optionSpecs} from '../preview/mining/catalogue.js';
import {modelEvidence,gearRows,hasRatios,sourceIndex,suggestedSpecs} from '../preview/mining/research.js';

const props=defineProps({model:{type:Object,required:true},draftSpecs:Object,chosen:String});
const emit=defineEmits(['apply']);
const info=computed(()=>props.model.mining),review=computed(()=>info.value.review);
const local=value=>t(value,miningEnglish(value));
const label=option=>Object.entries(option).map(([key,value])=>local(key)+' · '+local(value)).join('  /  ');
const facts=shallowRef([]),ratios=shallowRef([]),sources=shallowRef({});
const search=ref(''),rpmOnly=ref(false),loading=ref(false),error=ref(''),ratio=ref(''),tab=ref('');
let request=0;
async function load(){
  const seq=++request;
  loading.value=true;error.value='';facts.value=[];ratios.value=[];sources.value={};ratio.value='';search.value='';rpmOnly.value=false;
  tab.value=hasRatios(props.model)?'gear':info.value.proposal||!props.draftSpecs?'facts':'summary';
  try{
    const [list,table,refs]=await Promise.all([modelEvidence(info.value),gearRows(props.model),sourceIndex()]);
    if(seq!==request)return;
    facts.value=list;ratios.value=table;sources.value=refs;
  }catch(e){if(seq===request)error.value=t('Лавлагаа уншихад алдаа гарлаа.','Could not load references.');}
  finally{if(seq===request)loading.value=false;}
}
watch(()=>props.model,load,{immediate:true});
const grades={
 row:['Хүснэгт','Table'],test:['Туршилт','Test'],case:['Талбайн жишээ','Field case'],regional:['Бүс','Regional'],
 paired:['Хос хүснэгт','Paired'],conditional:['Нөхцөлтэй','Conditional'],family:['Цуврал','Series'],review:['Нягтлах','Verify'],
 option:['Сонголт','Option'],chart:['График','Chart'],listing:['Жагсаалт','Listing'],candidate:['Шинэ лавлагаа','New reference']
};
const available=computed(()=>facts.value.filter(f=>(!rpmOnly.value||f.unit==='rpm')&&matchesText([f.field,f.en,f.value,f.src,f.unit,f.condition,f.locator].join(' '),search.value)));
const rated=computed(()=>suggestedSpecs(props.model,facts.value));
const applied=(specs,ref)=>props.chosen===ref && Object.entries(specs).every(([k,v])=>Number(props.draftSpecs?.[k])===v);
const active=computed(()=>ratios.value.find(r=>r.exact===Number(ratio.value)&&ratio.value!==''));
const englishField=computed(()=>({
 'Эргүүлэх момент, Н·м':'Torque, N·m','Загвар':'Model','Өргөн × урт, мм':'Width × length, mm','Ашиглалтын жин':'Operating weight',
 'Момент, Н·м':'Torque, N·m','Хөдөлгүүрийн чадал, кВт':'Engine power, kW','Ашиглалтын жин, т':'Operating weight, t','Асгах өндөр, м':'Discharge height, m',
 'Альтернатор':'Alternator','Хөдөлгүүрийн хурд, эрг/мин':'Engine speed, rpm','M2max, кН·м':'M2max, kN·m','Моторын чадал, кВт':'Motor rating, kW',
 'Моторын сонголт, кВт':'Motor options, kW','Хөдөлгүүрийн эзлэхүүн':'Engine displacement','Хөдөлгүүр / кВт / эрг/мин':'Engine / kW / rpm',
 'Тээвэрлэх даац, т':'Tramming capacity, t'
})[review.value?.field]||'Published units');
const showFact=f=>[f.value,f.unit].filter(v=>v!=null&&v!=='').join(' ');
const ratioRef=r=>r.src+' · iN '+r.nominal+' · i '+r.exact;
const noteFor=o=>label(o).slice(0,240);
const refOptions=computed(()=>info.value.options||[]);
</script>
<template>
<section class="mining-details" :aria-label="t('Загварын лавлагаа','Model reference')">
  <div class="row spread">
    <div class="row">
      <BookOpen :size="16"/><strong>{{info.maker}} · {{info.designation}}</strong>
      <small>{{info.asOf}} · {{info.count}} {{t('үзүүлэлт','values')}}</small>
    </div>
    <small v-if="info.proposal">{{t('Шинэ лавлагаа. Суурилуулсан хувилбарыг пайзтай тулгана уу.','New reference. Check the installed variant against its nameplate.')}}</small>
  </div>
  <small v-if="!model.builtin">{{t('Ажлын орчинд хадгалсан утга давуу үйлчилнэ.','Your saved version supplies the defaults.')}}</small>
  <aside v-if="review" class="decision">
    <strong>{{t(review.field,englishField)}} · {{review.src}}</strong>
    <div class="row">
      <span v-if="review.current!=null">{{review.action==='rename'?t('Өмнөх нэр','Previous name'):t('Эх утга','Original')}} · {{review.current}}</span>
      <span>{{review.action==='rename'?t('Зассан нэр','Corrected name'):review.action==='variant'?t('Хувилбар','Variant'):t('Нягтлах утга','Check value')}} · {{review.proposed}}</span>
    </div>
    <small>{{t(review.reason,review.action==='rename'?'The previous designation remains searchable.':review.action==='check'?'This value is excluded from automatic entry. Check the original units and document.':'Verify the nameplate, attachment and duty. Different configurations are listed separately.')}}</small>
  </aside>
  <div v-if="info.bearings?.length" class="mine-codes">
    <small>{{t('Холхивчны лавлагаа','Bearing references')}}</small>
    <span v-for="b in info.bearings" :key="[b.end,b.code,b.src,b.optional].join()">{{b.end}} {{b.code}} {{b.optional?'· 037':''}} · {{b.src}}</span>
    <small>{{t('Суурилуулсан кодыг цэг бүр дээр шалгана.','Verify the installed code by position.')}}</small>
  </div>
  <div v-if="refOptions.length" class="mine-codes">
    <small>{{draftSpecs?t('Пайзтай тохирох хувилбарыг сонгоно уу.','Choose the configuration matching the nameplate.'):t('Хувилбарууд','Configurations')}}</small>
    <template v-for="(option,i) in refOptions" :key="i">
      <button v-if="draftSpecs" type="button" class="btn small" :aria-pressed="applied(optionSpecs(option),noteFor(option))" @click="emit('apply',optionSpecs(option),noteFor(option))">
        <Check v-if="applied(optionSpecs(option),noteFor(option))" :size="13"/>{{label(option)}}
      </button>
      <span v-else>{{label(option)}}</span>
    </template>
  </div>
  <small v-if="info.notice">{{local(info.notice)}}</small>
  <div v-if="draftSpecs&&Object.keys(rated).length" class="row">
    <button type="button" class="btn small" :aria-pressed="applied(rated,info.sourceId)" @click="emit('apply',rated,info.sourceId)">{{t('Сонгож бөглөх','Use these ratings')}}</button>
    <small v-for="(v,k) in rated" :key="k">{{t(...specFields[k])}} · {{v}}</small>
  </div>
  <div class="mine-tabs" role="group" :aria-label="t('Дэлгэрэнгүй','Details')">
    <button type="button" :aria-pressed="tab==='summary'" @click="tab='summary'">{{t('Хураангуй','Summary')}}</button>
    <button type="button" v-if="hasRatios(model)" :aria-pressed="tab==='gear'" @click="tab='gear'">{{t('Дамжуулгын харьцаа','Ratios')}} · {{ratios.length}}</button>
    <button type="button" :aria-pressed="tab==='facts'" @click="tab='facts'">{{t('Үзүүлэлт','Specifications')}} · {{info.count}}</button>
    <button type="button" :aria-pressed="tab==='docs'" @click="tab='docs'">{{t('Эх сурвалж','Sources')}} · {{info.sources.length}}</button>
  </div>
  <small v-if="loading" role="status">{{t('Уншиж байна…','Loading…')}}</small>
  <div v-else-if="error" role="alert">{{error}} <button type="button" class="link" @click="load">{{t('Дахин унших','Retry')}}</button></div>
  <template v-else-if="tab==='summary'">
    <dl class="mine-refs">
      <div v-for="(v,k) in model.specs" :key="k"><dt>{{t(...specFields[k])}}</dt><dd>{{v}}</dd></div>
      <div v-for="(v,k) in info.reference" :key="k"><dt>{{local(k)}}</dt><dd>{{local(v)}}</dd></div>
    </dl>
    <small v-if="!Object.keys(model.specs).length">{{t('Пайз, паспортаас нэрлэсэн утгыг шалгаж оруулна уу.','Enter rated specifications from a nameplate or datasheet.')}}</small>
    <a :href="info.source.url" class="link" target="_blank" rel="noopener noreferrer"><ExternalLink :size="13"/>{{info.source.publisher}} · {{local(info.source.title)}} · {{local(info.locator)}}</a>
  </template>
  <template v-else-if="tab==='docs'">
    <a v-for="key in info.sources" :key="key" class="link ref-doc" :href="sources[key].url" target="_blank" rel="noopener noreferrer">
      <ExternalLink :size="14"/>{{key}} · {{sources[key].publisher}} · {{sources[key].title}} · {{sources[key].format}}
    </a>
  </template>
  <template v-else-if="tab==='gear'">
    <div class="row">
      <label class="field"><span>{{t('Нэрлэсэн ба бодит харьцаа','Nominal and exact ratios')}}</span>
        <select v-model="ratio"><option value="">{{t('Пайзаар сонгох','Select using the plate')}}</option>
          <option v-for="r in ratios" :key="r.exact" :value="r.exact">iN {{r.nominal}} · i {{r.exact}}</option>
        </select>
      </label>
      <div v-if="active" class="mine-codes">
        <span v-if="active.mn2_kNm!=null">Mn2 · {{active.mn2_kNm}} kN·m</span>
        <template v-else><span>M2max · {{active.M2max_kNm}} kN·m</span><span>J1 · {{active.J1_kgm2}} kg·m²</span></template>
        <a class="link" :href="sources[active.src].url" target="_blank" rel="noopener noreferrer">{{active.src}} {{active.page?'· p. '+active.page:''}} <ExternalLink :size="12"/></a>
        <button type="button" v-if="draftSpecs" class="btn small" :aria-pressed="applied({ratio:active.exact},ratioRef(active))" @click="emit('apply',{ratio:active.exact},ratioRef(active))">{{t('Харьцааг хэрэглэх','Apply ratio')}}</button>
      </div>
    </div>
    <small>{{t('iN нь нэрлэсэн харьцаа. Техникийн талбарт i утгыг сонгож оруулна.','iN is nominal. Applying a row fills the exact ratio i.')}}</small>
  </template>
  <template v-else>
    <div class="row spread">
      <input type="search" class="control fact-search" v-model="search" :aria-label="t('Үзүүлэлт хайх','Find specification')" :placeholder="t('Үзүүлэлт, утга, нэгж, эх…','Field, value, unit, source…')"/>
      <label class="check-label" v-if="info.rpmCount"><input type="checkbox" v-model="rpmOnly"/> RPM · {{info.rpmCount}}</label>
    </div>
    <small v-if="info.rpmCount">{{t('Эргэлтийн утга бүрийн гол, горимыг шалгана уу. Хэмжсэн RPM тусдаа хадгалагдана.','Check the shaft and duty of each speed. Measured RPM is stored separately.')}}</small>
    <div class="mine-facts">
      <div v-for="(f,i) in available" :key="i">
        <span>{{t(f.field,f.en)}}</span><strong>{{showFact(f)}}</strong>
        <small>{{t(...grades[f.grade])}}</small>
        <a class="link" target="_blank" rel="noopener noreferrer" :href="f.source.url">{{f.src}} <ExternalLink :size="12"/></a>
        <small class="fact-note" v-if="f.condition">{{f.condition}}</small>
        <small class="fact-note">{{f.locator}} {{f.line?'· '+t('эхийн мөр','extracted line')+' '+f.line:''}}</small>
      </div>
      <small v-if="!available.length">{{t('Илэрцгүй','No results')}}</small>
    </div>
  </template>
</section>
</template>
<style scoped>
.mining-details{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:14px 16px;background:var(--subtle);border-radius:9px;line-height:1.5;min-width:0;white-space:normal;overflow-wrap:anywhere;font-size:.875rem;text-align:left}
.mining-details strong{font-weight:550}
.mining-details .link{font-size:.81rem;white-space:normal;text-align:left}
.mining-details svg{flex-shrink:0}
.decision{border-inline-start:3px solid var(--accent);background:var(--surface);padding:9px 12px;border-radius:5px;display:grid;gap:4px}
.mine-refs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr));gap:9px 16px;margin:0}
.mine-refs dt{font-size:.78rem;color:var(--muted)}
.mine-refs dd{font-size:.875rem;font-weight:500;margin:0;font-variant-numeric:tabular-nums}
.mine-codes,.mine-tabs{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.mine-codes span,.mine-codes .btn,.mine-tabs button{background:var(--surface);border-radius:6px;line-height:1.5;white-space:normal;height:auto;padding:6px 10px;font-size:.75rem;text-align:start;border:1px solid var(--line);color:inherit}
.mine-tabs button{border:0;background:transparent;padding:8px 12px;cursor:pointer;color:var(--muted)}
.mine-tabs{border-bottom:1px solid var(--line);padding-bottom:5px}
.mine-tabs button[aria-pressed=true],.mining-details button[aria-pressed=true]{background:var(--blue-bg);color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
.mine-facts{max-height:355px;overflow:auto;border-radius:8px;background:var(--surface);padding:0 12px}
.mine-facts>div{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,.7fr) auto;gap:2px 10px;padding:9px 0;border-bottom:1px solid var(--line);align-items:baseline}
.mine-facts .fact-note{grid-column:1/-1;font-size:.76rem}
.mining-details .fact-search{width:min(340px,100%);min-width:0}
@media(max-width:660px){.mine-facts>div{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.mining-details{padding:9px}.mine-tabs{gap:0}.mine-tabs button{padding:6px}.mine-facts{padding:0 8px}}
</style>
