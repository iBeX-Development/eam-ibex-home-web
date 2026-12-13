<script setup>
import { nextTick, ref } from 'vue';

const props = defineProps({
  items: { type: Array, required: true },
  modelValue: { type: String, required: true },
  prefix: { type: String, required: true },
  label: { type: String, required: true },
});
const emit = defineEmits(['update:modelValue']);
const element = ref(null);

function navigate(event, index) {
  const size = props.items.length;
  const targets = { ArrowLeft: (index + size - 1) % size, ArrowRight: (index + 1) % size, Home: 0, End: size - 1 };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  const next = targets[event.key];
  emit('update:modelValue', props.items[next].id);
  nextTick(() => element.value?.querySelectorAll('[role=tab]')[next]?.focus());
}
</script>

<template>
  <div ref="element" class="tabs workspace-tabs" role="tablist" :aria-label="label">
    <button v-for="(item, index) in items" :id="prefix + '-' + item.id" :key="item.id" type="button"
      class="tab" :class="{active: modelValue === item.id}" role="tab" :aria-selected="modelValue === item.id"
      :tabindex="modelValue === item.id ? 0 : -1" :aria-controls="prefix + '-panel-' + item.id"
      @click="emit('update:modelValue', item.id)" @keydown="navigate($event, index)">
      {{ item.label }}<span v-if="item.count != null" class="tab-count">{{ item.count }}</span>
    </button>
  </div>
</template>
