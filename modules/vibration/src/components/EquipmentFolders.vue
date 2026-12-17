<script setup>
import {computed,reactive} from 'vue';
import {ChevronRight,Folder,Copy} from '@lucide/vue';
import {t,may} from '../client.js';
import {norm} from '../preview/equipment.js';
const props=defineProps({items:Array,path:Array,expand:Boolean,level:{type:Number,default:0}});
const emit=defineEmits(['copy']);
const opened=reactive(new Set());
const groups=computed(()=>{
  const map=new Map();
  for (const item of props.items) {
    const name=item[props.path[props.level]];
    const key=norm(name);
    if(!map.has(key))map.set(key,{key,name,items:[]});
    map.get(key).items.push(item);
  }
  return [...map.values()].sort((a,b)=>a.key.localeCompare(b.key,undefined,{numeric:true}));
});
</script>
<template>
<div class="ea-folders">
  <details v-for="g in groups" :key="g.key" :open="expand||opened.has(g.key)"
    @toggle="e=>e.target.open?opened.add(g.key):opened.delete(g.key)">
    <summary><ChevronRight :size="14"/><Folder :size="16"/>{{g.name||t('Тодорхойгүй','Unspecified')}}<small>{{g.items.length}}</small></summary>
    <template v-if="expand||opened.has(g.key)">
    <EquipmentFolders v-if="level+1<path.length" :items="g.items" :level="level+1" :expand="expand" :path="path" @copy="emit('copy',$event)"/>
    <div v-else v-for="asset in g.items" :key="asset.id" class="ea-leaf">
      <RouterLink class="link" :to="'/assets/'+asset.id">{{asset.code}} · {{asset.name}}<small>{{asset.locationLabel}}</small></RouterLink>
      <button v-if="may('admin')" type="button" class="btn small" @click="emit('copy',asset)"><Copy :size="14"/>{{t('Хуулах','Copy')}}</button>
    </div>
    </template>
  </details>
</div>
</template>
