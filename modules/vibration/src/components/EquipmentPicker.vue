<script setup>
import {computed,ref,watch,useId,nextTick} from 'vue';
import {ChevronDown, Check} from '@lucide/vue';
import {assetLabel, norm, searchText} from '../preview/equipment.js';
import {t} from '../client.js';

const props=defineProps({items:{type:Array,required:true}, label:String, all:String, disabled:Boolean, placeholder:String});
const model=defineModel({type:String,default:''});
const emit=defineEmits(['change']);
const uid=useId(), query=ref(''), open=ref(false), active=ref(-1), size=ref(30), list=ref(null);
const selected=computed(()=>props.items.find(item=>item.id===model.value));
const caption=item=>item.title || assetLabel(item);
const indexed=computed(()=>props.items.map(item=>({item,index:norm([item.title,item.search,searchText(item),item.axis].join(' '))})));
const matches=computed(()=>{
  const words=norm(query.value).split(' ').filter(Boolean);
  const rows=indexed.value.filter(row=>words.every(word=>row.index.includes(word))).map(row=>row.item);
  return props.all && !words.length ? [{id:'',title:props.all},...rows] : rows;
});
const visible=computed(()=>matches.value.slice(0,size.value));
function close(){open.value=false;query.value='';active.value=-1;size.value=30;}
function choose(row){
  if (!row) return;
  const changed=model.value!==row.id;
  model.value=row.id;
  close();
  if (changed) emit('change',row.id);
}
function search(event){open.value=true;query.value=event.target.value;active.value=-1;size.value=30;if(list.value)list.value.scrollTop=0;}
function navigate(event){
  if (event.key==='Escape' && open.value){event.stopPropagation();event.preventDefault();close();return;}
  if (event.key==='Enter'){
    event.preventDefault();
    if (!open.value) open.value=true;
    else choose(visible.value[active.value<0?0:active.value]);
    return;
  }
  if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  open.value=true;
  active.value=Math.min(matches.value.length-1,Math.max(0,active.value+(event.key==='ArrowDown'?1:-1)));
  if (active.value>=size.value) size.value+=30;
  nextTick(()=>list.value?.children[active.value]?.scrollIntoView?.({block:'nearest'}));
}
function more(){const el=list.value;if(el && el.scrollHeight-el.scrollTop-el.clientHeight<45)size.value+=30;}
watch(()=>props.disabled,close);
</script>
<template>
<div class="field equip-pick" @focusout="close">
  <label :for="uid">{{props.label}}</label>
  <div class="pick-anchor">
    <input :id="uid" role="combobox" :value="open?query:selected?caption(selected):all||''" autocomplete="off"
      :disabled="disabled" aria-autocomplete="list" :aria-controls="uid+'-results'" :aria-expanded="open"
      :aria-activedescendant="active>=0?uid+'-'+active:undefined"
      :placeholder="placeholder||t('Код, нэр, байршлаар хайх','Search code, name or location')"
      @keydown="navigate" @input="search" @focus="open=true" @click="open=true"/>
    <ChevronDown :size="15"/>
    <div v-if="open" :id="uid+'-results'" ref="list" class="pick-results" role="listbox" :aria-label="props.label" @mousedown.prevent @scroll="more">
      <div v-for="(item,i) in visible" :key="item.id" :id="uid+'-'+i" role="option"
        :aria-selected="item.id===model" :class="{highlight:i===active}" @click="choose(item)">
        <span>{{caption(item)}}</span><Check v-if="item.id===model" :size="14"/>
      </div>
      <small v-if="!visible.length">{{t('Тохирох бүртгэл олдсонгүй','No matching records')}}</small>
    </div>
  </div>
</div>
</template>
<style scoped>
.equip-pick,.pick-anchor { min-width:0; }
.pick-anchor { position:relative; }
.equip-pick label{font-size:.8125rem;color:var(--muted)}
.pick-anchor input { width:100%;padding-right:30px;text-overflow:ellipsis; }
.pick-anchor>svg {position:absolute;right:10px;top:50%;transform:translateY(-50%);pointer-events:none;}
.pick-results { position:absolute;z-index:20;inset:calc(100% + 4px) 0 auto; background:var(--surface);
  border:1px solid var(--control-line);border-radius:8px;box-shadow:0 8px 24px #1018281f;
  max-height:min(34dvh,275px);overflow:auto;overscroll-behavior:contain; }
.pick-results>div,.pick-results>small { display:flex;align-items:center;justify-content:space-between;padding:9px 11px;font-size:.8125rem;cursor:pointer;overflow-wrap:anywhere; }
.pick-results>div:hover,.pick-results .highlight { background:var(--subtle); }
.pick-results [aria-selected=true] { color:var(--accent);background:var(--mint); }
</style>
