<script setup>
import { modulePath } from '../module-paths.js';
import { onMounted, ref } from 'vue';
import { migrationFormat } from '../preview/migration-format.js';
import { api, auth, downloadFile, formatTime, t } from '../client.js';
const environment = ref(null);
const error = ref('');
const mapping = ref(null);
const files = ref([]);
const results = ref([]);
const storage = ref(null);
const mib = value => (value / (1024 * 1024)).toFixed(1) + ' MiB';
const working = ref(false);
const backupFile = ref(null);
const inspection = ref(null);
const storageScan = ref(null);
const members = ref([]);
const memberError = ref(false);
const memberBusy = ref(false);
const roles = {
  viewer: ['Уншигч', 'Viewer'],
  operator: ['Оператор', 'Operator'],
  analyst: ['Шинжээч', 'Analyst'],
  admin: ['Админ', 'Administrator'],
};
async function memberRequest(patch) {
  memberBusy.value = true;
  memberError.value = false;
  try {
    const response = await fetch(modulePath('api/account/members'), {
      method: patch ? 'PATCH' : 'POST', cache: 'no-store',
      ...(patch ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) } : {}),
    });
    if (!response.ok) throw new Error('Workspace membership unavailable.');
    members.value = (await response.json()).members;
  } catch {
    memberError.value = true;
  } finally { memberBusy.value = false; }
}
function setRole(event, member) {
  const role = event.target.value;
  event.target.value = member.role;
  if (role !== member.role) void memberRequest({ memberId: member.id, role });
}
async function localBackup() {
  working.value = true;
  error.value = '';
  try { await downloadFile('/backup/file'); }
  catch (issue) { error.value = issue.message; }
  finally { working.value = false; }
}
async function restore(step) {
  if (!backupFile.value) return;
  working.value = true;
  error.value = '';
  try {
    const form = new FormData();
    form.set('file', backupFile.value);
    inspection.value = await api('/backup/' + step, { method: 'POST', body: form });
    if (step === 'restore') environment.value = await api('/admin/status');
  } catch (issue) { error.value = issue.message; }
  finally { working.value = false; }
}
async function temporaryStorage(apply = false) {
  working.value = true;
  error.value = '';
  try {
    storageScan.value = await api('/storage/' + (apply ? 'clean' : 'inspect'), { method: apply ? 'POST' : 'GET' });
  } catch (issue) { error.value = issue.message; }
  finally { working.value = false; }
}
function reset() { results.value = []; storage.value = null; }
async function transfer(step) {
  if (!mapping.value || working.value) return;
  const form = new FormData();
  form.append('manifest', mapping.value);
  for (const file of files.value) form.append('source', file);
  working.value = true;
  error.value = '';
  try {
    const checked = await api('/migration/' + step, { method: 'POST', body: form });
    results.value = checked.items;
    storage.value = checked.storage;
    if (step === 'apply') environment.value = await api('/admin/status');
  } catch (issue) { error.value = issue.message; }
  finally { working.value = false; }
}
const manifestExample = JSON.stringify({
  schema: migrationFormat, source: 'Previous workspace',
  records: [{
    legacyId: 'legacy-id', filename: 'record.csv', sha256: '64 hexadecimal characters',
    pointId: 'P01-M1', sessionName: 'Session name', measuredAt: '2026-12-10T01:00:00Z',
    mapping: { kind: 'waveform', format: 'csv', layout: 'csv_two_headers', timeUnit: 's', timeColumn: 0,
      channels: [{ column: 1, unit: 'm/s²', axis: 'Radial' }] },
  }],
}, null, 2);
const state = status => ({
  ready: t('Хэш таарсан', 'Hash matched'), existing: t('Өмнө шилжсэн', 'Already imported'),
  missing_point: t('Зорилтот цэг олдсонгүй', 'Target point missing'),
  quota_exceeded: t('Браузерийн хадгалалтын зай хүрэлцэхгүй', 'Insufficient browser storage'),
  missing_stored_source: t('Хадгалсан эх файл дутуу', 'Stored original is missing'),
  missing_source: t('Эх файл дутуу', 'Source file missing'), hash_mismatch: t('Хэш зөрсөн', 'Hash mismatch'),
  invalid: t('Зураглал дутуу', 'Invalid mapping'), duplicate_id: t('ID давхардсан', 'Duplicate ID'),
  conflict: t('Өмнөх бүртгэлтэй зөрсөн', 'Conflicting prior import'),
  imported: t('Шилжсэн', 'Imported'), rejected: t('Импортын алдаа', 'Rejected'),
}[status] ?? status);
onMounted(async () => {
  if (auth.member?.owner) void memberRequest();
  try { environment.value = await api('/admin/status'); } catch (issue) { error.value = issue.message; } });
</script>
<template>
  <section class="stack">
    <div class="page-head">
      <div><h1>{{ t('Удирдлага', 'Administration') }}</h1><p>{{ t('Нэвтрэлтийн төрөл, өгөгдлийн сан ба сүүлийн аудитын бүртгэл.', 'Identity, database and recent audit entries.') }}</p></div>
      <RouterLink class="btn small" to="/settings">{{ t('Тохиргоо руу буцах', 'Back to settings') }}</RouterLink>
    </div>
    <div v-if="error" class="flash error" role="alert">{{ error }}</div>
    <div v-if="environment" class="panel">
      <dl class="info-grid"><div><dt>{{ t('Хувилбар', 'Version') }}</dt><dd>{{ environment.version }}</dd></div>
        <div><dt>{{ t('Нэвтрэлт', 'Identity') }}</dt><dd>{{ environment.identity }}</dd></div>
        <div><dt>{{ t('Өгөгдлийн сан', 'Database') }}</dt><dd>{{ environment.store }}</dd></div></dl>
      <div class="row">
        <RouterLink class="btn small" to="/bearings">{{ t('Холхивчийн каталог', 'Bearing catalogue') }}</RouterLink>
        <RouterLink class="btn small" to="/standards">{{ t('Стандартын сан', 'Standards library') }}</RouterLink>
        <RouterLink class="btn small" to="/assets">{{ t('Төхөөрөмж ба цэг', 'Equipment and points') }}</RouterLink>
      </div>
      <p class="muted">{{ t('Энэ браузерт хадгалсан аудит. Нэвтрэлтийн хүрээг Sites удирдана.', 'Audit stored in this browser. Sites manages sign-in access.') }}</p>
      <div class="table-scroll"><table><thead><tr><th>{{ t('Үйлдэл', 'Action') }}</th><th>{{ t('Цаг', 'Time') }}</th><th>{{ t('Гүйцэтгэсэн', 'Actor') }}</th><th>{{ t('Объектын ID', 'Object ID') }}</th></tr></thead><tbody>
        <tr v-for="entry in environment.entries" :key="entry.id">
          <td>{{ entry.name }}</td><td>{{ formatTime(entry.createdAt) }}</td>
          <td>{{ entry.actorId ? entry.actor : t('Өмнөх бүртгэл', 'Legacy entry') }}
            <small v-if="entry.actorId" :title="entry.actorId">{{ roles[entry.actorRole] ? t(...roles[entry.actorRole]) : '—' }} · {{ entry.actorId.slice(0, 12) }}</small></td>
          <td class="mono">{{ entry.objectId ?? '—' }}<small v-if="entry.objectVersion">{{ entry.objectVersion }}</small></td>
        </tr>
      </tbody></table></div>
    </div>
    <article v-if="auth.member?.owner" class="panel stack">
      <h2>{{ t('Ажлын орчны эрх', 'Workspace roles') }}</h2>
      <p class="muted">{{ t('Сайтад нэвтэрч бүртгэгдсэн гишүүдийн апп доторх эрхийг сонгоно.', 'Assign in-app roles to members who have signed in to the site.') }}</p>
      <p v-if="memberError" class="flash error" role="alert">{{ t('Хэрэглэгчийн эрхийг унших эсвэл хадгалах боломжгүй байна.', 'Workspace roles could not be loaded or saved.') }}</p>
      <p v-if="memberBusy" class="muted" role="status">{{ t('Уншиж байна…', 'Loading…') }}</p>
      <div v-if="members.length" class="table-scroll">
        <table><thead><tr><th>{{ t('Хэрэглэгч', 'Member') }}</th><th>{{ t('Эрх', 'Role') }}</th></tr></thead><tbody>
          <tr v-for="member in members" :key="member.id">
            <td>{{ member.name || member.id }}</td>
            <td v-if="member.owner">{{ t('Эзэмшигч', 'Owner') }}</td>
            <td v-else><select :aria-label="t('Эрх', 'Role') + ' · ' + (member.name || member.id)"
              :value="member.role" :disabled="memberBusy" @change="setRole($event, member)">
              <option v-for="(label, role) in roles" :key="role" :value="role">{{ t(...label) }}</option>
            </select></td>
          </tr>
        </tbody></table>
      </div>
    </article>
    <article class="panel stack">
      <h2>{{ t('Браузерын сангийн нөөц ба сэргээх', 'Browser database backup and restore') }}</h2>
      <p>{{ t('Нөөцөд энэ браузерт хадгалсан эх файл, хэмжилт, шинжилгээ, сургалтын шошго, загвар, шийдвэр, тайлан, лавлах ба аудит багтана. Серверийн IoT түүхийг тусад нь хадгалдаг. Сэргээхдээ хэш ба холбоосыг шалгана. Одоо байгаа бүртгэлийг дарж бичихгүй.',
        'This browser backup includes local files, measurements, analyses, labels, models, decisions, reports, references and audit entries. Server-side IoT history is separate. Restore verifies digests and links and preserves existing records.') }}</p>
      <div class="row">
        <button class="btn primary" :disabled="working" @click="localBackup">{{ t('Браузерын нөөц татах', 'Download browser backup') }}</button>
        <label class="field"><span>{{ t('Нөөц файл', 'Backup file') }}</span>
          <input type="file" accept=".vibbackup" :disabled="working" @change="backupFile=$event.target.files?.[0]; inspection=null">
        </label>
        <button class="btn" :disabled="working || !backupFile" @click="restore('inspect')">{{ t('Нөөцийг шалгах', 'Verify backup') }}</button>
        <button class="btn" :disabled="working || !inspection?.newRows || inspection?.conflicts.length || inspection?.applied"
          @click="restore('restore')">{{ t('Зөрчилгүй бүртгэлийг сэргээх', 'Restore verified records') }}</button>
      </div>
      <p v-if="inspection" :class="inspection.conflicts.length ? 'flash warn' : 'muted'" role="status">
        {{ inspection.applied ? t('Сэргээсэн', 'Restored') : t('Шинээр нэмэх', 'New records') }} {{ inspection.newRows }} ·
        {{ t('Ижил', 'Identical') }} {{ inspection.unchanged }} · {{ t('Зөрчил', 'Conflicts') }} {{ inspection.conflicts.length }}
      </p>
      <div class="row">
        <button class="btn small" :disabled="working" @click="temporaryStorage()">{{ t('Түр хадгалалт шалгах', 'Inspect temporary storage') }}</button>
        <button v-if="storageScan?.count && !storageScan.applied" class="btn small" :disabled="working" @click="temporaryStorage(true)">{{ t('Хугацаа дууссан түр өгөгдлийг цэвэрлэх', 'Clear expired temporary data') }}</button>
      </div>
      <p v-if="storageScan" class="muted" role="status">
        {{ storageScan.applied ? t('Цэвэрлэсэн', 'Removed') : t('30 хоногоос өмнөх түр файл', 'Temporary files older than 30 days') }} · {{ storageScan.count }} · {{ mib(storageScan.bytes) }}
      </p>
    </article>
    <details class="panel">
      <summary>{{ t('Өмнөх хэмжилт шилжүүлэх', 'Migrate previous measurements') }}</summary>
      <div class="stack reference-form">
        <p>{{ t('Зөвшөөрсөн эх файлуудыг зураглалын JSON-той хамт сонгоно. Урьдчилсан шалгалт нь ID, зорилтот цэг, SHA-256-ийг тулгана.', 'Choose authorized original files with a JSON mapping. The dry run checks legacy IDs, target points and SHA-256.') }}</p>
        <details><summary>{{ t('JSON зураглалын жишээ', 'JSON mapping example') }}</summary><pre class="mono">{{ manifestExample }}</pre></details>
        <div class="fields">
          <label class="field"><span>{{ t('JSON зураглал', 'JSON mapping') }}</span><input type="file" accept=".json" :disabled="working" @change="mapping=$event.target.files[0]; reset()"></label>
          <label class="field"><span>{{ t('Анхны хэмжилтийн файлууд', 'Original measurement files') }}</span><input type="file" multiple :disabled="working" @change="files=Array.from($event.target.files); reset()"></label>
        </div>
        <div class="row">
          <button class="btn" :disabled="!mapping || working" @click="transfer('inspect')">{{ t('Бичилтгүй шалгах', 'Run dry validation') }}</button>
          <button class="btn primary" :disabled="working || !results.some(item=>item.status==='ready')" @click="transfer('apply')">{{ t('Таарсан файлыг шилжүүлэх', 'Import matched files') }}</button>
        </div>
        <p v-if="storage" :class="storage.fits ? 'muted' : 'flash warn'">{{ t('Шинээр хадгалах эх файлын хэмжээ', 'New original files') }} · {{ mib(storage.requiredBytes) }}<template v-if="storage.availableBytes!=null"> · {{ t('Браузерийн тооцоолсон сул зай', 'Estimated free browser space') }} {{ mib(storage.availableBytes) }}</template></p>
        <div v-if="results.length" class="table-scroll">
          <table><thead><tr><th>{{ t('Эх хэмжилтийн ID', 'Source measurement ID') }}</th><th>{{ t('Эх файл','Source') }}</th><th>{{ t('Төлөв','Status') }}</th><th>{{ t('Бүртгэлийн ID', 'Record ID') }}</th></tr></thead><tbody>
            <tr v-for="row in results" :key="row.index"><td>{{ row.legacyId }}</td><td>{{ row.filename }}<small class="mono">{{ row.expectedSha256 }}</small></td>
              <td>{{ state(row.status) }}<small v-if="row.detail">{{ row.detail }}</small></td>
              <td><RouterLink v-if="row.recordId" class="link mono" :to="'/measurements/' + row.recordId">{{ row.recordId }}</RouterLink><span v-else>—</span></td></tr>
          </tbody></table>
        </div>
      </div>
    </details>
  </section>
</template>
