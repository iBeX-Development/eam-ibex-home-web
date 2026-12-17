<script setup>
import {computed,useId} from 'vue';
import {MapPin} from '@lucide/vue';
import {t} from '../client.js';
import {norm,place,placeKeys} from '../preview/equipment.js';
const props=defineProps({items:Array});
const draft=defineModel({type:Object,required:true});
const id=useId();
const locations=computed(()=>[...new Map(props.items.filter(a=>a.site).map(a=>[norm(place(a)),a])).values()]);
const fields=[
  ['Байгууллага','Organization'],['Объект / Байршил','Site / Location'],
  ['Цех / Хэсэг','Workshop / Area'],['Шугам','Line']
];
const hints=[['Байгууллагын нэр','Organization name'],['Жишээ нь Баяжуулах үйлдвэр','e.g. Processing plant'],
  ['Жишээ нь Насосны станц','e.g. Pump station'],['Жишээ нь Шугам 1','e.g. Line 1']];
function fill(a){for (const k of placeKeys) draft.value[k]=a[k]||'';}
function choices(i){
  const parent=placeKeys.slice(0,i);
  return [...new Set(locations.value.filter(a=>parent.every(k=>!draft.value[k]||norm(draft.value[k])===norm(a[k]))).map(a=>a[placeKeys[i]]).filter(Boolean))];
}
</script>
<template>
<div class="stack compact">
  <div v-if="locations.length" class="row">
    <button v-for="item in locations.slice(-3).reverse()" :key="item.id" class="btn small" type="button"
      :aria-pressed="place(item)===place(draft)" @click="fill(item)"><MapPin :size="14"/>{{place(item)}}</button>
  </div>
  <div class="ea-fields">
    <label v-for="(key,i) in placeKeys" :key="key" class="field">
      <span>{{t(...fields[i])}}{{key==='site'?' *':''}}</span>
      <input v-model="draft[key]" maxlength="100" :list="id+key" :required="key==='site'" :placeholder="t(...hints[i])"/>
      <datalist :id="id+key"><option v-for="v in choices(i)" :key="v" :value="v"/></datalist>
    </label>
  </div>
</div>
</template>
