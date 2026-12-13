<script setup>
import { modulePath } from '../module-paths.js';
defineProps({ name: { type: String, required: true }, size: { type: Number, default: 17 } });
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <use :href="modulePath('icons/v47-lucide.svg#lucide-' + name)" />
  </svg>
</template>
