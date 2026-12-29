<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { Archive, FolderInput, RotateCcw, Trash2, X } from '@lucide/vue';
import { api, t } from '../client.js';
import EquipmentPicker from './EquipmentPicker.vue';

const props = defineProps({ action: String, items: Array, equipment: Array });
const emit = defineEmits(['close', 'saved', 'reload']);
const dialog = ref(null);
const busy = ref(false);
const error = ref('');
const stale = ref(false);
const equipmentId = ref('');
const pointId = ref('');
const points = ref([]);
const pointLoading = ref(false);
const names = ref([]);
const reason = ref('');
const bound = props.items.some(row => row.fromDevice);
const mode = ref(bound ? 'folder' : 'point');
const folderChoice = ref('new');
const folderName = ref('');
const existing = computed(() => folderChoice.value.startsWith('existing:'));
const folder = computed(() => existing.value ? folderChoice.value.slice(9) : folderChoice.value === 'new' ? folderName.value.trim().replace(/\s+/g, ' ') : '');
const asset = computed(() => props.equipment.find(row => row.id === equipmentId.value));
const point = computed(() => points.value.find(row => row.id === pointId.value));
const icon = { move: FolderInput, archive: Archive, trash: Trash2, restore: RotateCcw };
const labels = computed(() => ({
  move: t('Шилжүүлэх','Move'), archive: t('Архивлах','Archive'),
  trash: t('Хогийн саванд хийх','Move to Trash'), restore: t('Сэргээх','Restore'),
}));
const targetArchive = computed(() => props.items.filter(r => r.state === 'trash' && r.priorState === 'archived').length);
const same = computed(() => props.items.filter(row => mode.value === 'folder' ? row.folder === folder.value
  : row.equipmentId === equipmentId.value && row.pointId === pointId.value).length);
const ready = computed(() => props.action !== 'move' || (same.value < props.items.length &&
  (mode.value === 'folder' ? folderChoice.value === 'none' || !!folder.value : point.value && !pointLoading.value)));
onMounted(async () => {
  dialog.value.showModal();
  if (props.action !== 'move') return;
  try {
    names.value = (await api('/records/folder-options')).items;
  } catch (issue) { error.value = issue.message; }
});
watch(equipmentId, async id => {
  points.value = [];
  pointId.value = '';
  error.value = '';
  pointLoading.value = true;
  try {
    const result = await api('/equipment/' + encodeURIComponent(id) + '/options');
    if (id === equipmentId.value) points.value = result.items;
  } catch (issue) { if (id === equipmentId.value) error.value = issue.message; }
  finally { if (id === equipmentId.value) pointLoading.value = false; }
});
function close() {
  if (busy.value) return;
  dialog.value.close();
  emit(stale.value ? 'reload' : 'close');
}
async function submit() {
  if (busy.value || !ready.value || stale.value) return;
  const destination = mode.value === 'folder' ? { type: 'folder', name: folder.value }
    : { type: 'point', equipmentId: equipmentId.value, pointId: pointId.value };
  const selection = props.items.map(({ id, inputRevisionId, classificationRevision, sequence }) =>
    ({ id, inputRevisionId, classificationRevision, sequence }));
  busy.value = true;
  error.value = '';
  try {
    const result = await api('/records/manage', { method: 'POST', body: {
      action: props.action, selection, destination, reason: reason.value, confirmTrash: props.action === 'trash',
    } });
    dialog.value.close();
    const targetLabel = mode.value === 'folder' ? folder.value || t('Хавтасгүй','Unfiled')
      : [asset.value?.code, point.value?.code].filter(Boolean).join(' · ');
    emit('saved', { ...result, action: props.action, targetLabel, targetArchive: targetArchive.value });
  } catch (issue) {
    stale.value = issue.code === 'REVISION_CHANGED';
    error.value = issue.message;
  } finally { busy.value = false; }
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="measurement-dialog-title" @cancel.prevent="close">
    <form class="stack" @submit.prevent="submit">
      <header class="row spread">
        <h2 id="measurement-dialog-title" class="row" :class="{ danger:action==='trash' }">
          <component :is="icon[action]" :size="20"/>{{ labels[action] }}
        </h2>
        <button type="button" autofocus class="btn small icon-only" :aria-label="t('Хаах','Close')" :disabled="busy" @click="close"><X :size="17"/></button>
      </header>
      <div class="picked">
        <strong>{{ t('Сонгосон хэмжилт','Selected measurements') }} · {{ items.length }}</strong>
        <ul>
          <li v-for="item in items" :key="item.id">
            <span>{{ item.filename || item.sessionName }}</span>
            <small>{{ item.equipmentCode }} · {{ item.pointCode }}{{ item.folder ? ' · ' + item.folder : '' }}</small>
          </li>
        </ul>
      </div>
      <template v-if="action === 'move'">
        <div class="mode row" role="group" :aria-label="t('Шилжүүлэх газар','Destination')">
          <button class="btn small" type="button" :disabled="bound || busy" :aria-pressed="mode==='point'" @click="mode='point'">{{ t('Төхөөрөмж / цэг','Equipment / point') }}</button>
          <button class="btn small" type="button" :disabled="busy" :aria-pressed="mode==='folder'" @click="mode='folder'">{{ t('Хавтас','Folder') }}</button>
        </div>
        <p v-if="bound" class="muted">{{ t('IoT хэмжилтийн цэг мэдрэгчтэйгээ холбоотой тул зөвхөн хавтас сольж болно.','IoT measurements are tied to their registered point. Only the folder can change.') }}</p>
        <template v-if="mode==='point'">
          <EquipmentPicker v-model="equipmentId" :items="equipment" :label="t('Шинэ төхөөрөмж','Destination equipment')" :disabled="busy"/>
          <EquipmentPicker v-model="pointId" :items="points" :label="t('Шинэ хэмжилтийн цэг','Destination measurement point')"
            :disabled="busy || !points.length" :placeholder="pointLoading?t('Уншиж байна…','Loading…'):t('Цэг сонгох','Choose a point')"/>
          <p v-if="equipmentId && !pointLoading && !points.length" class="muted">{{ t('Энэ төхөөрөмжид цэг бүртгээгүй байна.','No points are registered for this equipment.') }}</p>
          <p v-if="point" class="target">{{ [asset.code, point.code, asset.manufacturer, asset.model].filter(Boolean).join(' · ') }}</p>
          <p class="muted">{{ t('Эх дохио, өмнөх шинжилгээ хэвээр үлдэнэ. Шинэ цэгийн калибровкийг дахин шалгана уу.', 'Original signals and past analyses stay intact. Verify calibration at the new point.') }}</p>
        </template>
        <template v-else>
          <label class="field"><span>{{ t('Хавтас сонгох','Destination folder') }}</span>
            <select v-model="folderChoice" :disabled="busy">
              <option v-for="name in names" :key="name" :value="'existing:'+name">{{ name }}</option>
              <option value="new">{{ t('Шинэ хавтас үүсгэх','Create a folder') }}</option>
              <option value="none">{{ t('Хавтаснаас гаргах','Remove from folder') }}</option>
            </select>
          </label>
          <label v-if="folderChoice==='new'" class="field"><span>{{ t('Хавтасны нэр','Folder name') }}</span>
            <input v-model="folderName" maxlength="100" required :disabled="busy" autocomplete="off">
          </label>
          <p class="muted">{{ t('Төхөөрөмж, хэмжилтийн цэг болон сувгууд өөрчлөгдөхгүй.','Equipment, point and channels will stay the same.') }}</p>
        </template>
        <p v-if="same && (mode==='point' ? point : folder || folderChoice==='none')" class="muted">{{ t('Сонгосон байршилд аль хэдийн байгаа хэмжилт','Already at this destination') }} · {{ same }}</p>
      </template>
      <p v-else-if="action==='archive'">{{ t('Эдгээр хэмжилтийг идэвхтэй жагсаалтаас хасна. Архиваас сэргээж болно.','These measurements will leave the active list. You can restore them from the archive.') }}</p>
      <p v-else-if="action==='trash'">{{ t('Сонгосон хэмжилтүүдийг хогийн саванд хийх үү? Эх файл, шинжилгээний түүх хадгалагдана. Хогийн савнаас буцаан сэргээж болно.', 'Move the selected measurements to Trash? Original files and analysis history will be kept. You can restore the measurements later.') }}</p>
      <div v-else class="row">
        <span v-if="items.length>targetArchive">{{ t('Идэвхтэй жагсаалтад сэргээх','Restore to Active') }} · {{ items.length-targetArchive }}</span>
        <span v-if="targetArchive">{{ t('Архивт буцаах','Restore to Archive') }} · {{ targetArchive }}</span>
      </div>
      <label class="field"><span>{{ t('Шалтгаан (заавал биш)','Reason (optional)') }}</span><input v-model.trim="reason" maxlength="500" :disabled="busy"></label>
      <div v-if="error" role="alert" class="flash error">{{ error }}</div>
      <footer class="row">
        <button class="btn" type="button" :disabled="busy" @click="close">{{ stale?t('Жагсаалт шинэчлэх','Refresh list'):t('Болих','Cancel') }}</button>
        <button v-if="!stale" class="btn primary" :class="{ destructive:action==='trash' }" :disabled="!ready||busy">
          {{ busy?t('Хадгалж байна…','Saving…'):labels[action] }}{{ !busy && items.length>1 ? ' · '+(action==='move'?items.length-same:items.length) : '' }}
        </button>
      </footer>
    </form>
  </dialog>
</template>
<style scoped>
dialog { width:min(33rem, calc(100vw - 24px)); max-height:90dvh; padding:0; border:1px solid var(--line);
  border-radius:15px; background:var(--surface); color:var(--ink); box-shadow:0 22px 72px #0a173b35; overscroll-behavior:contain; }
dialog::backdrop { background:#0c183b68; }
form { padding:20px; font-size:.875rem; grid-template-columns:minmax(0,1fr); }
.picked { background:var(--subtle); border-radius:9px; padding:12px 14px; }
ul { margin:6px 0 0; max-height:15dvh; overflow:auto; padding:0; }
li { display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:2px 12px; padding:3px 0; overflow-wrap:anywhere; }
li small { color:var(--muted); }
.mode .btn { flex:1 1 auto; }
.mode .btn[aria-pressed=true], .target { background:var(--mint); border-color:var(--accent); color:var(--accent); }
.target { padding:10px; border-radius:7px; font-weight:600; overflow-wrap:anywhere; }
.danger { color:var(--red); }
.btn.destructive, .btn.destructive:hover:not(:disabled) { color:white; background:#b12d43; border-color:#b12d43; }
footer { justify-content:flex-end; }
dialog :deep(.pick-results) { max-height:min(25dvh,205px); }
@media(max-width:520px){form{ padding:14px;gap:12px; }}
</style>
