<script setup>
import V47Icon from './V47Icon.vue';

defineProps({
  options: { type: Array, required: true },
  disabled: Boolean,
});
const value = defineModel({ type: String, default: '' });
</script>

<template>
  <span class="control wrapped-select" :class="{ 'is-disabled': disabled }">
    <span class="wrapped-select-label" aria-hidden="true">
      {{ options.find(option => option.value === value)?.label ?? '—' }}
    </span>
    <V47Icon name="chevron-down" :size="15"/>
    <select v-model="value" :disabled="disabled">
      <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
  </span>
</template>

<style scoped>
.wrapped-select {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .5rem;
}
.wrapped-select-label { min-width: 0; overflow-wrap: anywhere; }
.wrapped-select svg { flex: none; }
.wrapped-select select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.wrapped-select:has(select:focus-visible) { outline: 3px solid var(--focus); outline-offset: 2px; }
.is-disabled { color: var(--muted); background: var(--subtle); border-color: var(--line); }
.is-disabled select { cursor: not-allowed; }
</style>
