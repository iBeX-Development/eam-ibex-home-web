<script setup>
import { computed, defineAsyncComponent, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft, ArrowRight, BrainCircuit, Pause, Play } from '@lucide/vue';
import { auth, inputDataLabel, measurementsLabel, loadAccount, may, signInUrl, t } from '../client.js';
import WorkflowIcon from '../components/WorkflowIcon.vue';
import { drawFlowsheet, flowLinkKinds } from '../flowsheet-layout.js';
import '../flowsheet.css';

const WorkflowDetail = defineAsyncComponent(() => import('../components/WorkflowDetail.vue'));
const route = useRoute();

const steps = [
  { id: 'input', to: '/import', row: 2, column: 1, title: inputDataLabel,
    detail: ['Файл, суваг, нэгж', 'Files, channels, units'] },
  { id: 'quality', to: '/import', row: 2, column: 2, title: ['Чанарын шалгалт', 'Quality checks'],
    detail: ['Fs, хугацаа, калибровк', 'Sample rate, time, calibration'] },
  { id: 'measurements', to: '/measurements', row: 2, column: 3, title: measurementsLabel,
    detail: ['Эх файл, сесс, суваг', 'Source files, sessions, channels'] },
  { id: 'analysis', to: '/analysis', row: 2, column: 4, animateBorder: true, title: ['Спектрийн шинжилгээ', 'Spectrum analysis'],
    detail: ['FFT, PSD, долгион', 'FFT, PSD, waveforms'] },
  { id: 'review', to: '/reviews', row: 2, column: 5, title: ['Шинжээчийн хяналт', 'Expert review'],
    detail: ['Нотолгоо, шийдвэр', 'Evidence and decisions'] },
  { id: 'ai', to: '/ai-analysis', row: 1, column: 5, tone: 'ai', animateBorder: true, title: ['AI шинжилгээ', 'AI analysis'],
    detail: ['Баталсан нотолгоо, дүгнэлтийн санал', 'Approved evidence, suggested findings'] },
  { id: 'report', to: '/reports', row: 2, column: 6, title: ['Тайлан ба стандарт', 'Reports & standards'],
    detail: ['Дүгнэлт, хувилбар', 'Findings and versions'] },
  { id: 'equipment', to: '/assets', row: 1, column: 1, tone: 'reference', title: ['Төхөөрөмж', 'Equipment'],
    detail: ['Цэг, мэдрэгч, калибровк', 'Points, sensors, calibration'],
    relation: ['→ Оролт ба Дата', '→ Inputs & Data'] },
  { id: 'datasets', to: '/research', row: 1, column: 2, tone: 'dataset', title: ['Датасет ба туршилт', 'Datasets and experiments'],
    detail: ['Хувилбар, үр дүн', 'Versions and results'],
    relation: ['Сонгосон файл → Оролт', 'Selected file → Inputs'] },
  { id: 'catalogue', to: '/bearings', row: 1, column: 4, tone: 'reference', title: ['Холхивчны каталог', 'Bearing catalogue'],
    detail: ['Загвар, лавлах давтамж', 'Models and fault frequencies'],
    relation: ['→ Спектрийн шинжилгээ', '→ Spectrum analysis'] },
  { id: 'standards', to: '/standards', row: 1, column: 6, tone: 'reference', title: ['Стандартын сан', 'Standards library'],
    detail: ['Хэмжүүр, шалгуур', 'Metrics and criteria'],
    relation: ['→ Тайлан ба стандарт', '→ Reports & standards'] },
  { id: 'overview', to: '/overview', row: 3, column: 3, title: ['Тойм', 'Overview'],
    detail: ['Хэмжилт, ажил, хяналтын төлөв', 'Measurements, jobs, review status'],
    relation: ['← Хэмжилт, шинжилгээ', '← Measurements, analysis'] },
  { id: 'monitoring', to: '/monitoring', row: 3, column: 4, title: ['Мониторинг', 'Monitoring'],
    detail: ['Хадгалсан PSD-ийн RMS тренд', 'RMS trend from saved PSD'],
    relation: ['← Спектрийн шинжилгээ', '← Spectrum analysis'] },
  { id: 'excel', to: '/analysis', row: 3, column: 5, tone: 'reference', title: ['Excel экспорт', 'Excel export'],
    detail: ['Сонгосон спектрийн цуваа', 'Selected spectrum series'],
    relation: ['← Спектрийн шинжилгээ', '← Spectrum analysis'] },
  { id: 'admin', to: '/settings/admin', row: 3, column: 2, role: 'admin', tone: 'admin', title: ['Удирдлага', 'Administration'],
    detail: ['Аудит, нөөцлөлт, сэргээх', 'Audit, backup, restore'],
    relation: ['← Хэмжилтийн бүртгэл', '← Measurement records'] },
];
const visibleSteps = computed(() => steps.filter(step => !step.role || may(step.role)));
const selectedFlow = computed(() => visibleSteps.value.find(step => step.id === route.query.flow));
const workspaceTarget = computed(() => auth.status === 'signed-in' &&
  (['input', 'quality'].includes(selectedFlow.value?.id) && !may('operator')
    || selectedFlow.value?.id === 'ai' && !may('analyst')) ? null : selectedFlow.value?.to ?? '/overview');
const overviewQuery = computed(() => {
  const query = { ...route.query };
  delete query.flow;
  return query;
});
const legend = [
  { kind: 'main', label: ['Үндсэн урсгал', 'Main workflow'] },
  { kind: 'branch', label: ['Лавлах ба салбар', 'References and branches'] },
  { kind: 'ai', label: ['AI шинжилгээ', 'AI analysis'] },
  { kind: 'feedback', label: ['Засвар, давтан хэмжилт', 'Correction and repeat measurement'] },
];

const board = ref(null);
const heading = ref(null);
const drawing = ref({ width: 1, height: 1, positions: {}, links: [] });

function measureDiagram() {
  const root = board.value;
  if (!root) return;
  const { left, top, width, height } = root.getBoundingClientRect();
  if (!width || !height) return;
  const positions = {};
  for (const node of root.querySelectorAll('[data-flow-step]')) {
    const rect = node.getBoundingClientRect();
    positions[node.dataset.flowStep] = {
      left: rect.left - left, right: rect.right - left, top: rect.top - top, bottom: rect.bottom - top,
      x: rect.left - left + rect.width / 2, y: rect.top - top + rect.height / 2, width: rect.width, height: rect.height,
    };
  }
  const vertical = getComputedStyle(root).getPropertyValue('--flow-direction').trim() === 'vertical';
  drawing.value = { width, height, positions, links: drawFlowsheet(positions, height, vertical) };
}

const paused = inject('homeMotionPaused');
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = ref(motion.matches);
const pageVisible = ref(!document.hidden);
const playing = computed(() => !paused.value && !reducedMotion.value && pageVisible.value);
let observer;

function updateMotionPreference() { reducedMotion.value = motion.matches; }
function updateVisibility() { pageVisible.value = !document.hidden; }

function observeBoard() {
  if (!observer) return;
  observer.disconnect();
  if (!board.value) return;
  observer.observe(board.value);
  for (const node of board.value.querySelectorAll('[data-flow-step]')) observer.observe(node);
  measureDiagram();
}

watch([visibleSteps, board], observeBoard, { flush: 'post' });
watch(() => selectedFlow.value?.id, async (id, previous) => {
  await nextTick();
  if (id) heading.value?.focus({ preventScroll: true });
  else board.value?.querySelector('[data-flow-step="' + previous + '"]')?.focus({ preventScroll: true });
}, { flush: 'post' });
onMounted(() => {
  motion.addEventListener('change', updateMotionPreference);
  document.addEventListener('visibilitychange', updateVisibility);
  observer = new ResizeObserver(measureDiagram);
  observeBoard();
});

onBeforeUnmount(() => {
  observer?.disconnect();
  motion.removeEventListener('change', updateMotionPreference);
  document.removeEventListener('visibilitychange', updateVisibility);
});
</script>

<template>
  <section class="workspace-home" aria-labelledby="flowsheet-title">
    <header class="flow-heading">
      <div>
        <h1 id="flowsheet-title" ref="heading" tabindex="-1">{{ selectedFlow ? t(...selectedFlow.title) : t('Системийн ажлын дараалал', 'System workflow') }}</h1>
        <p v-if="selectedFlow">{{ t('Алхам, салаа сонгож оролт, ажиллагаа, үр дүнг харна.', 'Select a step or branch to see its inputs, checks, and output.') }}</p>
        <p v-else>{{ t('Зангилаа сонгож тухайн хэсгийн дотоод урсгалыг нээнэ.', 'Select a node to open its detailed workflow.') }}</p>
      </div>
      <div class="flow-heading-actions">
        <RouterLink v-if="selectedFlow" :to="{path: '/', query: overviewQuery}" custom v-slot="{href, navigate}">
          <a :href="href" class="btn small" @click="navigate">
            <ArrowLeft :size="15" aria-hidden="true"/>{{ t('Ерөнхий урсгалд буцах', 'Back to overview flow') }}
          </a>
        </RouterLink>
        <RouterLink v-if="workspaceTarget" :to="workspaceTarget" custom v-slot="{href, navigate}">
          <a :href="auth.status === 'guest' ? signInUrl(workspaceTarget) : href"
            :target="auth.status === 'guest' ? '_top' : undefined"
            class="btn primary small" @click="auth.status === 'guest' || navigate($event)">
            {{ selectedFlow ? t('Хэсгийг нээх', 'Open workspace section') : t('Үндсэн цэс', 'Main menu') }}
            <ArrowRight :size="15" aria-hidden="true"/>
          </a>
        </RouterLink>
        <button v-if="!reducedMotion" type="button" class="btn small flow-motion" @click="paused = !paused">
          <component :is="paused ? Play : Pause" :size="14" aria-hidden="true"/>
          {{ paused ? t('Хөдөлгөөн үргэлжлүүлэх', 'Resume animation') : t('Хөдөлгөөн түр зогсоох', 'Pause animation') }}
        </button>
      </div>
    </header>
    <div v-if="auth.status === 'error'" class="flash error home-account-error" role="alert">
      <p>{{ t('Хэрэглэгчийн мэдээллийг ачаалж чадсангүй.', 'The account could not be loaded.') }}</p>
      <button type="button" class="btn small" @click="loadAccount">{{ t('Дахин оролдох', 'Retry') }}</button>
    </div>
    <WorkflowDetail v-if="selectedFlow" :key="selectedFlow.id" :flow-id="selectedFlow.id"
      :flows="visibleSteps" :base-query="overviewQuery" :playing="playing"/>
    <nav v-else ref="board" class="flow-board" :aria-label="t('Ажлын үе шатууд', 'Workflow steps')">
      <ul class="flow-legend">
        <li v-for="item in legend" :key="item.kind" :class="'flow-kind-' + item.kind">
          <span aria-hidden="true"></span>{{ t(...item.label) }}
        </li>
      </ul>
      <svg class="flow-connections" :viewBox="`0 0 ${drawing.width} ${drawing.height}`"
        aria-hidden="true" focusable="false">
        <defs>
          <marker v-for="kind in flowLinkKinds" :id="'flow-tip-' + kind" :key="kind" :class="'flow-kind-' + kind"
            viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto">
            <path class="flow-tip" d="M 2 1 L 9 5 L 2 9"/>
          </marker>
        </defs>
        <g v-for="link in drawing.links" :key="link.from + '-' + link.to"
          :class="'flow-kind-' + link.kind" :data-flow-link="link.from + '-' + link.to">
          <path class="flow-trace" :d="link.path" :marker-end="'url(#flow-tip-' + link.kind + ')'"/>
          <g v-if="playing" :key="link.path" class="flow-runners">
            <g v-for="begin in link.motion.starts" :key="begin" class="flow-runner" opacity="0">
              <path class="flow-trail" d="M -13 0 H -5"/>
              <path class="flow-chevron" d="M -6 -3.5 L 0 0 L -6 3.5"/>
              <animateMotion :path="link.path" :begin="begin" :dur="link.motion.duration" rotate="auto"
                calcMode="linear" keyPoints="0;1;1" :keyTimes="link.motion.pathTimes" repeatCount="indefinite"/>
              <animate attributeName="opacity" :begin="begin" :dur="link.motion.duration"
                values="0;1;1;0;0" :keyTimes="link.motion.opacityTimes" repeatCount="indefinite"/>
            </g>
          </g>
          <text v-if="link.caption" class="flow-caption" :x="link.caption[0]" :y="link.caption[1]"
            :text-anchor="link.captionAnchor ?? 'middle'">{{ t(...link.label) }}</text>
        </g>
      </svg>
      <RouterLink v-for="step in visibleSteps" :key="step.id" :to="{path: '/', query: {...overviewQuery, flow: step.id}}"
        custom v-slot="{href, navigate}">
        <a :href="href" :data-flow-step="step.id" :data-flow-tone="step.tone"
          class="flow-step" :class="{ 'flow-step-main': step.row === 2 }"
          :style="{ '--flow-row': step.row, '--flow-column': step.column }" @click="navigate">
          <svg v-if="step.animateBorder && playing && drawing.positions[step.id]" class="flow-step-border" aria-hidden="true">
            <rect v-for="layer in 3" :key="layer" :class="'flow-step-border-' + layer" x="1" y="1"
              :width="drawing.positions[step.id].width - 2" :height="drawing.positions[step.id].height - 2" rx="13" pathLength="100"/>
          </svg>
          <span class="flow-step-icon">
            <BrainCircuit v-if="step.id === 'ai'" :size="27" :stroke-width="1.65" aria-hidden="true"/>
            <WorkflowIcon v-else :name="step.id"/>
          </span>
          <span class="flow-step-copy">
            <strong>{{ t(...step.title) }}</strong>
            <small>{{ t(...step.detail) }}</small>
            <small v-if="step.relation" class="flow-compact-relation">{{ t(...step.relation) }}</small>
          </span>
        </a>
      </RouterLink>
    </nav>
  </section>
</template>
