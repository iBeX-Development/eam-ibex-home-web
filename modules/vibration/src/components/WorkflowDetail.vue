<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { ArrowDownRight, CornerUpLeft, Split } from '@lucide/vue';
import { may, t } from '../client.js';
import { workflowDetails } from '../workflow-details.js';
import WorkflowStepDetails from './WorkflowStepDetails.vue';
import '../workflow-detail.css';

const props = defineProps({
  flowId: { type: String, required: true },
  flows: { type: Array, required: true },
  baseQuery: { type: Object, required: true },
  playing: Boolean,
});

const stages = computed(() => workflowDetails[props.flowId].map(stage => ({
  ...stage,
  branches: (stage.branches || []).filter(branch => !branch.role || may(branch.role)),
})));
const allSteps = computed(() => stages.value.flatMap(stage => [stage, ...stage.branches]));
const selectedId = ref(null);
const active = computed(() => allSteps.value.find(stage => stage.id === selectedId.value) || stages.value[0]);

const inspector = computed(() => {
  const step = active.value;
  const stepTarget = allSteps.value.find(target => target.id === (step.returnTo || step.goTo));
  const nextFlow = props.flows.find(flow => flow.id === step.flow);
  return {
    step, stepTarget,
    flowTarget: nextFlow && { ...nextFlow, to: { path: '/', query: { ...props.baseQuery, flow: nextFlow.id } } },
  };
});

const narrowLayout = window.matchMedia('(max-width: 980px)');
const compact = ref(narrowLayout.matches);
const graph = ref(null);

function updateLayout() { compact.value = narrowLayout.matches; }

async function jumpToStep(id) {
  selectedId.value = id;
  await nextTick();
  const target = graph.value?.querySelector('[data-detail-step="' + id + '"]');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest' });
}

onMounted(() => narrowLayout.addEventListener('change', updateLayout));
onBeforeUnmount(() => narrowLayout.removeEventListener('change', updateLayout));
</script>

<template>
  <section class="workflow-detail-view" :class="{ 'workflow-playing': playing }" aria-labelledby="flowsheet-title">
    <div ref="graph" class="workflow-detail-board">
      <ol class="workflow-stages" :aria-label="t('Дотоод урсгалын алхмууд', 'Workflow steps')">
        <li v-for="(stage, index) in stages" :key="stage.id" class="workflow-stage"
          :class="{ 'workflow-stage-branches': stage.branches.length }">
          <div class="workflow-stage-main">
            <button type="button" class="workflow-step-button"
              :data-detail-step="stage.id"
              :aria-pressed="active.id === stage.id" aria-controls="workflow-step-inspector"
              @click="selectedId = stage.id">
              <span class="workflow-step-number" aria-hidden="true">{{ index + 1 }}</span>
              <span>{{ t(...stage.title) }}</span>
              <Split v-if="stage.branches.length" class="workflow-branch-mark" :size="16" aria-hidden="true"/>
            </button>
            <div v-if="index < stages.length - 1" class="workflow-next">
              <span class="workflow-next-wire" aria-hidden="true"><i></i></span>
              <small v-if="stage.nextLabel">{{ t(...stage.nextLabel) }}</small>
            </div>
          </div>
          <ul v-if="stage.branches.length" class="workflow-branches" :aria-label="t('Салаалсан алхмууд', 'Workflow branches')">
            <li v-for="branch in stage.branches" :key="branch.id" class="workflow-branch"
              :class="{ 'workflow-branch-return': branch.returnTo }">
              <span class="workflow-branch-wire" aria-hidden="true"><i></i></span>
              <div class="workflow-branch-body">
                <small class="workflow-branch-label">{{ t(...branch.condition) }}</small>
                <button type="button" class="workflow-step-button workflow-branch-button"
                  :data-detail-step="branch.id"
                  :aria-pressed="active.id === branch.id" aria-controls="workflow-step-inspector"
                  @click="selectedId = branch.id">
                  <CornerUpLeft v-if="branch.returnTo" :size="15" aria-hidden="true"/>
                  <ArrowDownRight v-else :size="15" aria-hidden="true"/>
                  <span>{{ t(...branch.title) }}</span>
                </button>
              </div>
            </li>
          </ul>
          <WorkflowStepDetails v-if="compact && (active.id === stage.id || stage.branches.some(branch => branch.id === active.id))"
            class="workflow-inline-details" v-bind="inspector" @select-step="jumpToStep"/>
        </li>
      </ol>
    </div>
    <WorkflowStepDetails v-if="!compact" v-bind="inspector" @select-step="jumpToStep"/>
  </section>
</template>
