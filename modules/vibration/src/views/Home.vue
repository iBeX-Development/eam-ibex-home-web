<script setup>
import { virtualMode } from '../environment.js';
import { computed, defineAsyncComponent, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft, ArrowRight, BrainCircuit, Pause, Play } from '@lucide/vue';
import { auth, inputDataLabel, measurementsLabel, loadAccount, may, signInUrl, t } from '../client.js';
import { useFlow } from '../flow/use-flow.js';
import { Check, AlertCircle, ArrowUpRight } from '@lucide/vue';
import FlowPicker from '../flow/FlowPicker.vue';
import WorkflowIcon from '../components/WorkflowIcon.vue';
import { drawFlowsheet, trainingPositions, inPathway, flowLinkKinds, workflowLinks } from '../flowsheet-layout.js';
import '../flowsheet.css';

const WorkflowDetail = defineAsyncComponent(() => import('../components/WorkflowDetail.vue'));
const route = useRoute();
const virtualPrompts = inject('virtualPrompts', null);

const steps = [
  { id: 'equipment', to: '/assets', row: 1, column: 1, tone: 'reference', title: ['Төхөөрөмж', 'Equipment'],
    detail: ['Цэг, мэдрэгч, калибровк', 'Points, sensors, calibration'],
    relation: ['→ IoT холболт', '→ IoT connections'] },
  { id: 'iot', to: '/iot', animateBorder: true, row: 1, column: 2, tone: 'reference', title: ['IoT холболт', 'IoT connections'],
    detail: ['Мэдрэгч, тренд, XYZ долгион', 'Sensors, trends, XYZ waveform'],
    relation: ['→ Оролт ба Дата', '→ Inputs & Data'] },
  { id: 'input', to: '/import', row: 2, column: 1, title: inputDataLabel,
    detail: ['IoT, файл, суваг, нэгж', 'IoT, files, channels, units'] },
  { id: 'quality', to: virtualMode ? '/import?step=quality' : '/import', row: 2, column: 2, title: ['Чанарын шалгалт', 'Quality checks'],
    detail: ['Fs, хугацаа, калибровк', 'Sample rate, time, calibration'] },
  { id: 'measurements', to: '/measurements', row: 2, column: 3, title: measurementsLabel,
    detail: ['Эх файл, сесс, суваг', 'Source files, sessions, channels'] },
  { id: 'analysis', to: '/analysis', row: 2, column: 4, animateBorder: true, title: ['Спектрийн шинжилгээ', 'Spectrum analysis'],
    detail: ['FFT, PSD, долгион', 'FFT, PSD, waveforms'] },
  { id: 'review', to: '/reviews', row: 2, column: 5, title: ['Шинжээчийн хяналт', 'Expert review'],
    detail: ['Нотолгоо, шийдвэр', 'Evidence and decisions'] },
  { id: 'ai', to: '/ai-analysis', row: 1, column: 5, tone: 'ai', animateBorder: true, title: ['AI шинжилгээ', 'AI analysis'],
    detail: virtualMode ? ['Загварын үнэлгээ, тайлбар', 'Local model and explanation'] : ['Загварын үнэлгээ, LLM тайлбар', 'Model scoring and LLM interpretation'] },
  { id: 'report', to: '/reports', row: 2, column: 6, title: ['Тайлан ба стандарт', 'Reports & standards'],
    detail: ['Дүгнэлт, хувилбар', 'Findings and versions'] },
  { id: 'datasets', to: '/research', row: 1, column: 3, tone: 'dataset', title: ['Датасет ба туршилт', 'Datasets and experiments'],
    detail: ['Хадгалсан XYZ, сургалт, үнэлгээ', 'Saved XYZ, training and evaluation'],
    relation: ['Хадгалсан XYZ эсвэл бэлэн багц', 'Saved XYZ or benchmark'] },
  { id: 'catalogue', to: '/bearings', row: 1, column: 4, tone: 'reference', title: ['Холхивчны каталог', 'Bearing catalogue'],
    detail: ['Загвар, лавлах давтамж', 'Models and fault frequencies'],
    relation: ['→ Спектрийн шинжилгээ', '→ Spectrum analysis'] },
  { id: 'standards', to: '/standards', row: 1, column: 6, tone: 'reference', title: ['Стандартын сан', 'Standards library'],
    detail: ['Хэмжүүр, шалгуур', 'Metrics and criteria'],
    relation: ['→ Спектрийн шинжилгээ, тайлан', '→ Spectrum analysis and reports'] },
  { id: 'overview', to: '/overview', row: 3, column: 3, title: ['Тойм', 'Overview'],
    detail: ['Хэмжилт, ажил, хяналтын төлөв', 'Measurements, jobs, review status'],
    relation: ['← Хэмжилт, шинжилгээ', '← Measurements, analysis'] },
  { id: 'monitoring', to: '/monitoring', row: 3, column: 4, title: ['Мониторинг', 'Monitoring'],
    detail: ['IoT тренд, PSD, загварын үнэлгээ', 'IoT trends, PSD and model scores'],
    relation: ['← Хэмжилтүүд, спектр', '← Measurements, spectrum'] },
  { id: 'excel', to: virtualMode ? '/reports?tab=export' : '/analysis', row: 3, column: 5, tone: 'reference', title: ['Excel экспорт', 'Excel export'],
    detail: ['Хэмжилт, спектр, тайлан', 'Measurements, spectra and reports'],
    relation: ['← Спектрийн шинжилгээ', '← Spectrum analysis'] },
  { id: 'admin', to: '/settings/admin', row: 3, column: 2, role: 'admin', tone: 'admin', title: ['Удирдлага', 'Administration'],
    detail: virtualMode ? ['Сургалтын дүр, үйлдлийн түүх','Training roles and activity'] : ['Аудит, браузерын нөөц, сэргээх', 'Audit, local backup and restore'],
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
  { kind:'dataset', label:['Датасет ба загвар','Data and models'] },
  { kind: 'ai', label: ['AI шинжилгээ', 'AI analysis'] },
  { kind: 'feedback', label: ['Засвар, давтан хэмжилт', 'Correction and repeat measurement'] },
];

const trainingNotes={
  iot:['Тренд эсвэл XYZ долгион хүлээн авна','Receive a trend or an XYZ waveform'],
  input:['XYZ долгионы суваг, нэгжийг шалгана','Check XYZ channels and units'],
  measurements:['Хадгалсан долгионоос сонгоно','Select saved waveforms'],
  datasets:['Бүлгээ баталж, загвараа сурган үнэлнэ','Confirm groups, train and evaluate'],
  monitoring:['Тренд хянах, шинэ долгион үнэлэх','Track trends and score new waves'],
  ai:['Баталсан загвараар шинэ долгион үнэлнэ','Classify a new waveform with an approved model'],
};
const paths = [
  {id:'all', name:['Ерөнхий урсгал','Overview']},
  {id:'training', name:['IoT ба сургалт','IoT and training']},
  {id:'review', name:['Хяналт ба тайлан','Review and reporting']},
  {id:'links', name:['Бүх холбоос','All connections']}
];
const focus = computed(()=>paths.find(p=>p.id===route.query.pathway)?.id ?? 'all');
const byId=computed(()=>new Map(visibleSteps.value.map(s=>[s.id,s])));
const boardSteps = computed(()=>focus.value==='training'
  ? Object.entries(trainingPositions).filter(([id])=>byId.value.has(id)).map(([id,[row,column]])=>({...byId.value.get(id),row,column}))
  : visibleSteps.value);
const connections = computed(()=>workflowLinks.filter(l=>byId.value.has(l.from)&&byId.value.has(l.to)));
const outgoing = id => connections.value.filter(l=>l.from===id && (focus.value==='all' || inPathway(l,focus.value)));
const highlighted = computed(()=>new Set(connections.value.filter(l=>inPathway(l,focus.value)).flatMap(l=>[l.from,l.to])));
const titleFor = id => t(...byId.value.get(id).title);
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
  drawing.value = { width, height, positions, links: drawFlowsheet(positions, height, vertical, focus.value) };
}

const paused = inject('homeMotionPaused');
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = ref(motion.matches);
const pageVisible = ref(!document.hidden);
const playing = computed(() => !paused.value && !reducedMotion.value && pageVisible.value);
const {info,recent,offline,orbit,pulse,opened,ready,notice,mark,traced,pick,close,reopen,progress,running}
  =useFlow(pageVisible,board,playing);
const quick=id=>ready.value&&(id==='iot'||id==='analysis'&&!!recent.value);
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

watch([visibleSteps, board, focus], observeBoard, { flush: 'post' });
watch(() => selectedFlow.value?.id, async (id, previous) => {
  await nextTick();
  if (id) heading.value?.focus({ preventScroll: true });
  else board.value?.querySelector('[data-flow-step="' + previous + '"] a')?.focus({ preventScroll: true });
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
        <p v-if="selectedFlow && virtualPrompts?.[selectedFlow.id]" class="vguide">{{ t(...virtualPrompts[selectedFlow.id]) }}</p>
        <p v-else-if="selectedFlow">{{ t('Алхам, салаа сонгож оролт, ажиллагаа, үр дүнг харна.', 'Select a step or branch to see its inputs, checks, and output.') }}</p>
        <p v-else>{{ t('Зангилаа сонгож тухайн хэсгийн дотоод урсгалыг нээнэ.', 'Select a node to open its detailed workflow.') }}</p>
      </div>
      <div class="flow-heading-actions">
        <RouterLink v-if="selectedFlow" :to="{path: '/', query: overviewQuery}" custom v-slot="{href, navigate}">
          <a :href="href" class="btn small" @click="navigate">
            <ArrowLeft :size="15" aria-hidden="true"/>{{ t('Ерөнхий урсгалд буцах', 'Back to overview flow') }}
          </a>
        </RouterLink>
        <button v-if="ready&&selectedFlow?.id==='iot'" type="button" class="btn small" aria-haspopup="dialog" @click="pick">
          {{ t('Өгөгдөл сонгох','Select data') }} <ArrowUpRight :size="15" aria-hidden="true"/>
        </button>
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
    <FlowPicker v-if="opened" @close="close" @progress="progress"/>
    <WorkflowDetail v-if="selectedFlow" :key="selectedFlow.id" :flow-id="selectedFlow.id"
      :flows="visibleSteps" :base-query="overviewQuery" :playing="playing"/>
    <template v-else>
    <div v-if="notice" role="alert" class="flash warn">{{ notice }}</div>
    <div class="flow-switch">
      <nav class="flow-picks" :aria-label="t('Урсгал сонгох','Workflow view')">
        <RouterLink v-for="p in paths" :key="p.id" replace :aria-current="focus===p.id?'page':undefined"
          :to="{path:'/',query:{...overviewQuery,pathway:p.id==='all'?undefined:p.id}}" :class="{picked:focus===p.id}">
          {{ t(...p.name) }}<span v-if="p.id==='links'"> · {{ connections.length }}</span>
        </RouterLink>
      </nav>
      <span v-if="focus==='review'" class="flow-hint">{{ t('Засварлахад шинжилгээ рүү, давтан хэмжихэд оролт руу буцна.','Amend the analysis or return to input for a repeat measurement.') }}</span>
      <span v-else-if="focus==='links'" class="flow-hint">{{ t('Эхлэл, очих хэсгийн нэрийг дарж зааврыг нээнэ.','Open either end to see how it works.') }}</span>
      <span v-else-if="focus==='training'" class="flow-hint">{{ t('Трендийг шууд хянана. Сургалтад шалгаж хадгалсан XYZ долгион ашиглана.','Monitor trends directly. Train on checked and saved XYZ waveforms.') }}</span>
      <span v-else class="flow-hint">{{ t('IoT → Оролт → Чанар → Хэмжилт → Датасет','IoT → Input → Quality → Measurements → Datasets') }}</span>
    </div>
    <div v-if="focus==='links'" class="flow-directory">
      <section v-for="s in visibleSteps.filter(s=>outgoing(s.id).length)" :key="s.id">
        <RouterLink class="flow-origin" :to="{path:'/',query:{...overviewQuery,flow:s.id}}">{{ t(...s.title) }}</RouterLink>
        <div><RouterLink v-for="l in outgoing(s.id)" :key="l.to" :to="{path:'/',query:{...overviewQuery,flow:l.to}}" :class="'flow-kind-'+l.kind">
          <span aria-hidden="true">→</span> {{ titleFor(l.to) }}<small v-if="l.label || l.note"> · {{ t(...(l.label || l.note)) }}</small>
        </RouterLink></div>
      </section>
    </div>
    <nav v-else ref="board"  class="flow-board" :class="{'flow-running':running}" :data-pathway="focus" :aria-label="t('Ажлын үе шатууд', 'Workflow steps')">
      <ul class="flow-legend">
        <li v-for="item in legend.filter(x=>focus!=='training'||x.kind!=='ai')" :key="item.kind" :class="'flow-kind-' + item.kind">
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
          :class="['flow-kind-' + link.kind,{'flow-traced':traced(link)}]" :data-flow-link="link.from + '-' + link.to">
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
      <RouterLink v-for="step in boardSteps" :key="step.id" :to="{path: '/', query: {...overviewQuery, flow: step.id}}"
        custom v-slot="{href, navigate}">
        <div :data-flow-step="step.id" :data-flow-tone="step.tone" :data-phase="mark(step.id)"
          :data-quick="quick(step.id)||undefined"
          class="flow-step" :class="{ 'flow-step-main': step.row === 2,'flow-packet':step.id==='iot'&&pulse&&playing,
              'flow-radio':step.id==='iot'&&playing&&info?.online>0,
              'flow-muted': !mark(step.id) && focus!=='all' && !highlighted.has(step.id) }"
          :style="{ '--flow-row': step.row, '--flow-column': step.column }">
          <svg v-if="step.animateBorder && playing && drawing.positions[step.id] && (step.id!=='iot'||orbit)" class="flow-step-border" aria-hidden="true">
            <rect v-for="layer in 3" :key="layer" :class="'flow-step-border-' + layer" x="1" y="1"
              :width="drawing.positions[step.id].width - 2" :height="drawing.positions[step.id].height - 2" rx="13" pathLength="100"/>
          </svg>
          <span v-if="mark(step.id)" class="flow-stage-dot" aria-hidden="true">
            <Check v-if="mark(step.id)==='done'" :size="13"/><AlertCircle v-else-if="mark(step.id)==='error'" :size="13"/><span v-else>●</span>
          </span>
          <span class="flow-step-icon">
            <BrainCircuit v-if="step.id === 'ai'" :size="27" :stroke-width="1.65" aria-hidden="true"/>
            <WorkflowIcon v-else :name="step.id"/>
          </span>
          <span class="flow-step-copy">
            <a :href="href" class="flow-step-link" @click="navigate"><strong>{{ t(...step.title) }}</strong></a>
            <template v-if="quick(step.id)&&step.id==='iot'">
              <small v-if="offline">{{ t('Холболтыг шалгах','Check connection') }}</small>
              <small v-else-if="!info">{{ t('Холболт шалгаж байна…','Checking connection…') }}</small>
              <small v-else-if="!info.total">{{ t('Мэдрэгч бүртгээгүй','No sensors linked') }}</small>
              <small v-else>
                <span v-if="virtualMode" :class="{'flow-connected':info.online}">{{ info.online?info.activeCode:t('Холбоогүй','Offline') }}</span>
                <span v-else :class="{'flow-connected':info.online}">{{ info.online }}/{{ info.total }} {{ t('холбоотой','online') }}</span> · XYZ {{ info.waves }}
                <span class="flow-stamp" v-if="info.last" :title="info.last">{{ t('Сүүлд','Last') }} · {{ info.last.split(' ').at(-1) }}</span>
              </small>
            </template>
            <template v-else-if="quick(step.id)">
              <small class="flow-clip" :title="recent.code+' · '+recent.channels">{{ recent.code }} · {{ recent.channels }}</small>
              <small class="flow-clip" :title="recent.stamp">{{ recent.synthetic?t('Жишээ','Sample'):t('Дууссан','Done') }} · {{ recent.stamp.split(' ').at(-1) }}</small>
            </template>
            <small v-else>{{ t(...(focus==='training' && trainingNotes[step.id] || step.detail)) }}</small>
            <button v-if="quick(step.id)" type="button" class="flow-quick-action"
              :aria-haspopup="step.id==='iot'?'dialog':undefined" :disabled="running"
              @click="step.id==='iot'?pick():reopen()">
              {{ step.id==='iot'?t('Өгөгдөл сонгох','Select data'):t('Үр дүн харах','View result') }}
              <ArrowUpRight :size="14" aria-hidden="true"/>
            </button>
            <small v-if="outgoing(step.id).length" class="flow-compact-relation">
              <span v-for="edge in outgoing(step.id)" :key="edge.to">→ {{ titleFor(edge.to) }}</span>
            </small>
          </span>
        </div>
      </RouterLink>
    </nav>
    </template>
  </section>
</template>
