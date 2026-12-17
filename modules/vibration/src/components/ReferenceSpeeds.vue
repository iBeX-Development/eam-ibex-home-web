<script setup>
import {computed} from 'vue';
import {t} from '../client.js';
import {nearbyReferenceSpeeds} from '../preview/bearings.js';
const props=defineProps({entry:Object,rpm:[Number,String],ring:String,disabled:Boolean,standalone:Boolean});
const emit=defineEmits(['select']);
const rows=computed(()=>nearbyReferenceSpeeds(props.entry,props.rpm,props.ring));
</script>
<template>
  <div class="stack compact" v-if="rows.length">
    <small>{{standalone?t('Ойролцоох лавлах мөрөөс сонгоно уу.','Select an adjacent catalogue row.'):t('Зөвхөн лавлах шугамын хурдыг сонгоно. Хэмжсэн RPM өөрчлөгдөхгүй.','Choose a speed for the reference lines only. Measured RPM stays unchanged.')}}</small>
    <div class="row"><button v-for="v of rows" :key="v" type="button" class="btn small" :disabled="disabled" @click="emit('select',v)">{{v}} RPM</button></div>
  </div>
</template>
