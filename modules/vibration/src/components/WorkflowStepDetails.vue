<script setup>
import { ArrowDownRight, CornerUpLeft } from '@lucide/vue';
import { t, may, auth } from '../client.js';

defineProps({
  step: { type: Object, required: true },
  stepTarget: { type: Object, default: null },
  flowTarget: { type: Object, default: null },
});
defineEmits(['select-step']);

const fields = [
  { key: 'input', label: ['Оролт', 'Input'] },
  { key: 'check', label: ['Системийн шалгалт ба ажиллагаа', 'System checks and processing'] },
  { key: 'action', label: ['Хэрэглэгчийн хийх үйлдэл', 'What the user does'] },
  { key: 'output', label: ['Гаралт', 'Output'] },
];
</script>

<template>
  <aside id="workflow-step-inspector" class="panel workflow-step-details" aria-labelledby="workflow-active-step">
    <header class="workflow-inspector-head">
      <p v-if="step.condition" class="workflow-inspector-condition">{{ t(...step.condition) }}</p>
      <h2 id="workflow-active-step" aria-live="polite">{{ t(...step.title) }}</h2>
    </header>
    <dl class="workflow-details-fields">
      <div v-for="field in fields" :key="field.key">
        <dt>{{ t(...field.label) }}</dt>
        <dd>{{ t(...step[field.key]) }}</dd>
      </div>
    </dl>
    <div v-if="stepTarget || flowTarget || step.open" class="workflow-inspector-actions">
      <RouterLink v-if="step.open && auth.status==='signed-in' && (!step.role||may(step.role))" :to="step.open" class="btn small primary">{{ t(...step.title) }}</RouterLink>
      <button v-if="stepTarget" type="button" class="btn small" @click="$emit('select-step', stepTarget.id)">
        <CornerUpLeft v-if="step.returnTo" :size="15" aria-hidden="true"/>
        <ArrowDownRight v-else :size="15" aria-hidden="true"/>
        {{ step.returnTo ? t('Буцах', 'Return to') : t('Үргэлжлүүлэх', 'Continue to') }} · {{ t(...stepTarget.title) }}
      </button>
      <RouterLink v-if="flowTarget" :to="flowTarget.to" custom v-slot="{href, navigate}">
        <a :href="href" class="btn small" @click="navigate">
          <ArrowDownRight :size="15" aria-hidden="true"/>
          {{ t(...flowTarget.title) }} · {{ t('Урсгалыг нээх', 'Open workflow') }}
        </a>
      </RouterLink>
    </div>
  </aside>
</template>
