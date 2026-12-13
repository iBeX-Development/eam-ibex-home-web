<script setup>
import { computed } from 'vue';
import { statusLabel } from '../client.js';
const props = defineProps({ state: String });
const tone = computed(() => {
  if (['valid','SUCCEEDED','APPROVED','APPROVE','READY'].includes(props.state)) return 'green';
  if (['limited','VALIDATING','PENDING','REMEASURE','AMEND'].includes(props.state)) return 'amber';
  if (['invalid','FAILED','REJECTED','CANCELED'].includes(props.state)) return 'red';
  if (['RUNNING','ACCEPTED','CANCEL_REQUESTED'].includes(props.state)) return 'blue';
  return 'neutral';
});
</script>
<template><span class="pill" :class="tone"><i></i>{{ statusLabel(state) }}</span></template>
