<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ShieldCheck, Database, RefreshCw } from '@lucide/vue';
import { formatTime, may, pretty, t, issueText } from '../client.js';
import { algorithms, examples, classes, groupReady } from '../research/field-models.js';
import { decide, passes, reasonText, registry, state } from '../research/training.js';

const route = useRoute(), router = useRouter();
const runs = shallowRef([]), busy = ref(false), loading = ref(true), note = ref(''), error = ref(''), model = ref('');
const pick = computed(() => runs.value.find(item => item.id === route.query.run) || runs.value[0]);
const data = computed(() => pick.value?.data);
const ranked = computed(() => [...(data.value?.models || [])].sort((a,b)=>b.metrics.macroF1-a.metrics.macroF1));
const selected = computed(() => ranked.value.find(m=>m.id===model.value) || ranked.value[0]);
const current = computed(() => selected.value && state(pick.value,selected.value.id));
const buttons = computed(() => current.value === 'approved' ? ['revoked'] : current.value === 'pending' ? ['approved','rejected'] : []);
const decisions = {
  approved: ['Баталсан','Approved'], rejected: ['Татгалзсан','Rejected'], revoked: ['Цуцалсан','Revoked'], pending: ['Хянах','Review'] };
const actions = { approved:['Батлах','Approve'], rejected:['Татгалзах','Reject'], revoked:['Баталгааг цуцлах','Revoke approval'] };
const percent = v => pretty(100*v,2)+'%';
const label = key => t(...(data.value.demo ? examples : classes)[key]);
const trials = computed(() => {
  let v = 0;
  return data.value.inputs.map((r,i)=>({...r, actual:data.value.split.validation[i]?selected.value.predictions[v++]:null}));
});
const limitsReviewed = ref(false);
const limitedIoT = computed(() => data.value.inputs.filter(r=>r.iot && r.limited));
const needsGroups = computed(() => data.value.inputs.some(r=>!groupReady(r)));
watch([() => pick.value?.id, model], () => { limitsReviewed.value=false; });
const hasNotes = computed(() => data.value.inputs.some(r=>r.limited));
const formatName = item => [item.name,formatTime(item.createdAt),item.hash.slice(0,8)].filter(Boolean).join(' · ');
async function refresh() {
  error.value = '';
  try { runs.value = await registry(); }
  catch (e) { error.value = reasonText(e,t); }
  finally { loading.value = false; }
}
function select(id) { router.replace({query:{tab:'models',run:id}}); }
watch(() => pick.value?.id, () => { model.value = ''; note.value = ''; });
watch(model, () => { note.value = ''; error.value = ''; });
onMounted(refresh);
async function review(action) {
  busy.value = true; error.value = '';
  try {
    await decide(pick.value.id, selected.value.id, action, note.value, current.value, limitsReviewed.value);
    note.value = '';
    await refresh();
  } catch(e) { error.value = reasonText(e,t); }
  finally { busy.value = false; }
}
</script>
<template>
  <div class="lab stack">
    <article class="panel stack compact">
      <div class="row spread">
        <h2 class="row"><Database :size="18"/>{{ t('Сургалтын түүх','Training history') }} · {{ runs.length }}</h2>
        <div class="row">
          <button class="btn small" :disabled="busy" @click="refresh"><RefreshCw :size="15"/>{{ t('Шинэчлэх','Refresh') }}</button>
          <RouterLink v-if="may('operator')" class="btn small" to="/research?tab=training">{{ t('Шинэ сургалт','New training') }}</RouterLink>
        </div>
      </div>
      <p v-if="loading" role="status">{{ t('Уншиж байна…','Loading…') }}</p>
      <p v-else-if="!pick" class="lab-empty">{{ t('Сургасан загвар алга. «Загвар сургах» хэсэгт өөрийн бичлэг эсвэл жишээ дохиог сонгоно уу.', 'No trained models yet. Train on recordings or try the example first.') }}</p>
      <template v-else>
        <div class="lab-filter row">
          <label class="field"><span>{{ t('Хадгалсан хувилбар','Saved version') }}</span>
            <select :value="pick.id" :disabled="busy" @change="select($event.target.value)">
              <option v-for="item in runs" :key="item.id" :value="item.id">{{ formatName(item) }} · {{ item.data.demo?t('Жишээ','Example'):t('Хэмжилт','Measurements') }}</option>
            </select>
          </label>
        </div>
        <p v-if="data.demo" class="flash warn">{{ t('Нийлэг дохиогоор хийсэн сургалтын жишээ. Энэ үр дүнг төхөөрөмжийн оношилгоонд ашиглахгүй.', 'Simulated training example. This result is excluded from equipment diagnosis.') }}</p>
        <p v-else-if="hasNotes" class="flash warn">{{ t('Чанарын тэмдэглэлтэй бичлэг бий. Шийдвэр гаргахаас өмнө доорх эх бичлэгүүдийг нягтална уу.', 'Some recordings have quality notes. Inspect the sources below before deciding.') }}</p>
        <dl class="research-facts">
          <div><dt>{{ t('Сургалт','Training') }}</dt><dd>{{ data.split.train }} / {{ data.inputs.length }}</dd></div>
          <div><dt>{{ t('Шалгалт','Validation') }}</dt><dd>{{ data.inputs.length-data.split.train }} · {{ data.split.holdout }} {{ t('бүлэг','groups') }}</dd></div>
          <div><dt>{{ t('Дохио','Signal') }}</dt><dd>{{ data.inputs[0].axis }} · {{ data.inputs[0].unit }} · {{ pretty(data.inputs[0].hz) }} Hz</dd></div>
          <div><dt>{{ t('Төлөв','Conditions') }}</dt><dd>{{ data.split.labels.map(label).join(' · ') }}</dd></div>
        </dl>
      </template>
    </article>
    <template v-if="pick">
      <article class="panel stack">
        <div class="row spread"><h2>{{ t('Загварын харьцуулалт','Compare models') }}</h2>
          <span class="muted">{{ t('Ижил шалгалтын бичлэгүүд · Macro F1-ээр эрэмбэлэв','Same validation recordings · Ranked by Macro F1') }}</span>
        </div>
        <div class="table-scroll"><table class="lab-scores">
          <thead><tr><th>{{ t('Загвар','Model') }}</th><th>Macro F1</th><th>Macro Recall</th><th>{{ t('Зөв ангилсан','Accuracy') }}</th><th>{{ t('Шийдвэр','Decision') }}</th></tr></thead>
          <tbody><tr v-for="m in ranked" :key="m.id" :class="{marked:selected.id===m.id}">
            <td><button class="btn small" :aria-pressed="m.id===selected.id" :disabled="busy" @click="model=m.id">{{ algorithms[m.id] }}</button></td>
            <td><div class="lab-bar"><span :style="{width:100*m.metrics.macroF1+'%'}"></span></div>{{ percent(m.metrics.macroF1) }}</td>
            <td>{{ percent(m.metrics.macroRecall) }}</td><td>{{ percent(m.metrics.accuracy) }} · {{ Math.round(m.metrics.accuracy*m.metrics.trials) }}/{{ m.metrics.trials }}</td>
            <td><span class="pill" :class="state(pick,m.id)==='approved'?'green':'blue'">{{ data.demo?t('Жишээ','Example'):t(...decisions[state(pick,m.id)]) }}</span></td>
          </tr></tbody>
        </table></div>
        <h3>{{ algorithms[selected.id] }} · {{ t('Ангиллын матриц','Confusion matrix') }}</h3>
        <div class="table-scroll"><table class="lab-matrix">
          <thead><tr><th>{{ t('Бодит / Таамаг','Actual / Predicted') }}</th>
            <th v-for="c in data.split.labels" :key="c">{{ label(c) }}</th><th>Recall</th></tr></thead>
          <tbody><tr v-for="(row,i) in selected.metrics.confusion" :key="i">
            <th>{{ label(data.split.labels[i]) }}</th>
            <td v-for="(n,j) in row" :key="j" :class="{match:n&&i===j, missed:n&&i!==j}">{{ n }}</td>
            <td>{{ percent(selected.metrics.recalls[i]) }}</td>
          </tr></tbody>
        </table></div>
        <p class="muted">{{ t('Мөр нь бодит төлөв, багана нь загварын таамаг. Диагональ дээрх тоо нь зөв ангилсан бичлэг. Цөөн бичлэгийн дүнг талбайн баталгаа гэж үзэхгүй.', 'Rows show actual conditions and columns show predictions. Diagonal counts are correct. Small samples do not establish field reliability.') }}</p>
        <details class="research-details">
          <summary>{{ t('Эх бичлэг, шошго, хуваалт','Sources, labels and split') }} · {{ trials.length }}</summary>
          <div class="stack compact">
            <p class="mono">{{ data.protocol }} · SHA-256 · {{ data.datasetHash }}</p>
            <p class="mono">{{ t('Загвар ба үр дүн','Models and results') }} · SHA-256 · {{ pick.hash }}</p>
            <div class="table-scroll"><table><thead><tr><th>{{ t('Эх бичлэг','Source') }}</th><th>{{ t('Бүлэг','Group') }}</th><th>{{ t('Шошго','Label') }}</th><th>{{ t('Нотолгоо','Evidence') }}</th><th>{{ t('Хуваалт','Split') }}</th><th>{{ t('Таамаг','Prediction') }}</th></tr></thead>
            <tbody><tr v-for="r in trials" :key="r.source">
              <td><template v-if="r.id"><RouterLink :to="'/measurements/'+r.id" class="link">{{ r.name }}</RouterLink> · v{{ r.version }} · {{ r.channelName }}<span v-if="r.iot"> · IoT</span>
                <small v-for="code in r.flags" :key="code" class="lab-note">{{ issueText({code}) }}</small></template><template v-else>{{ r.name }}</template></td>
              <td>{{ r.group }}</td><td>{{ label(r.label) }}</td><td>{{ r.reference }}</td>
              <td>{{ r.actual?t('Шалгалт','Validation'):t('Сургалт','Training') }}</td>
              <td>{{ r.actual?label(r.actual):'—' }}</td>
            </tr></tbody></table></div>
          </div>
        </details>
      </article>
      <article class="panel stack" v-if="!data.demo">
        <h2 class="row"><ShieldCheck :size="18"/>{{ t('Шинжээчийн шийдвэр','Analyst review') }} · {{ algorithms[selected.id] }}</h2>
        <p>{{ t('Шалгуур','Criteria') }} · Macro F1 ≥ {{ data.threshold }}% · {{ t('Төлөв бүрийн Recall тэгээс их байна. Баталсан загварыг шинэ долгионд зөвхөн урьдчилсан үнэлгээнд ашиглана.', 'Recall must be positive for every class. Approved models give preliminary estimates on new signals only.') }}</p>
        <div class="flash warn" v-if="needsGroups">
          {{ t('IoT бичлэгийн бүлгийг баталгаажуулаагүй байна. Бүлгээ нягталж, загвараа дахин сургана уу.', 'IoT trial groups were not verified. Review the groups and train again.') }}
          <RouterLink class="link" :to="{path:'/research',query:{tab:'training',records:data.inputs.map(r=>r.id).join(',')}}">{{ t('Бичлэгүүдийг нээх','Open recordings') }}</RouterLink>
        </div>
        <p class="flash warn" v-else-if="!passes(data,selected)">{{ t('Шалгуур хангаагүй. Андуурсан төлөвийн шошго, бичлэгийг нягталж, бие даасан өгөгдөл нэмээд дахин сургана уу.', 'Criteria not met. Review misclassifications and labels, add independent data and train again.') }}</p>
        <div class="flash warn stack compact" v-if="limitedIoT.length">
          <span>{{ t('Чанарын хязгаарлалттай IoT бичлэг','Limited-quality IoT recordings') }} · {{ limitedIoT.length }} / {{ data.inputs.length }}</span>
          <small v-for="code of [...new Set(limitedIoT.flatMap(r=>r.flags||[]))]" :key="code">{{ issueText({code}) }}</small>
          <label class="row" v-if="current==='pending' && may('analyst') && passes(data,selected)">
            <input type="checkbox" v-model="limitsReviewed" :disabled="busy"/>
            {{ t('Хязгаарлалтыг нягталсан. Зөвхөн урьдчилсан үнэлгээнд ашиглана.', 'I reviewed the limitations. Use for preliminary assessment only.') }}
          </label>
        </div>
        <div v-if="current==='approved' && passes(data,selected)" class="row">
          <RouterLink v-if="may('analyst')" class="btn small primary" :to="{path:'/ai-analysis',query:{model:pick.id+'_'+selected.id}}">{{ t('AI шинжилгээнд ашиглах','Use in AI analysis') }}</RouterLink>
          <RouterLink class="btn small" :to="{path:'/monitoring',query:{model:pick.id+'_'+selected.id}}">{{ t('IoT мониторинг','IoT monitoring') }}</RouterLink>
        </div>
        <template v-if="buttons.length && may('analyst')">
          <label class="field"><span>{{ t('Шийдвэрийн үндэслэл','Review notes') }}</span>
            <textarea v-model="note" maxlength="600" rows="2" :disabled="busy"></textarea></label>
          <div class="row"><button v-for="act in buttons" :key="act" class="btn small" :class="{primary:act==='approved'}" :disabled="busy||!note.trim()||(act==='approved'&&(!passes(data,selected)||(limitedIoT.length&&!limitsReviewed)))" @click="review(act)">{{ t(...actions[act]) }}</button></div>
        </template>
        <p v-else-if="!may('analyst')" class="muted">{{ t('Батлахад шинжээчийн эрх шаардлагатай.','Analyst access required to approve.') }}</p>
        <div v-for="d in pick.decisions" :key="d.id" class="lab-note">
          {{ formatTime(d.createdAt) }} · {{ d.actor }} · {{ algorithms[d.model] }} · {{ t(...decisions[d.state]) }} · {{ d.reason }}<small v-if="d.limitsReviewed"> · {{ t('Хязгаарлалтыг нягталсан','Limitations reviewed') }}</small>
        </div>
      </article>
    </template>
    <p v-if="error" class="flash error" role="alert">{{ error }}</p>
  </div>
</template>
