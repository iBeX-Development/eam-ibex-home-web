import { requireLive, virtualMode } from './environment.js';
import { modulePath, withinHome } from './module-paths.js';
import { reactive } from 'vue';
import { browserApi, readBrowserFile } from './preview/api.js';
import { dspProfileIssues, dspProfileName } from './preview/dsp-profiles.js';
import { operatingModeName } from './preview/migration-format.js';
import { configureWorkspace } from './preview/store.js';
import { measurementIssueLabels } from './preview/measurement-issues.js';
import { evidenceName } from './preview/evidence-name.js';

export const auth = reactive({ member: null, status: 'loading', preferenceStatus: '', sitesPreview: false });
const display = virtualMode ? new URLSearchParams(location.search) : null;
export const prefs = reactive(virtualMode ? {
  lang: display.get('lang') === 'en' ? 'en' : 'mn',
  theme: display.get('theme') === 'dark' ? 'dark' : 'light',
} : {
  lang: localStorage.getItem(withinHome ? 'ibex-lang' : 'vib-lang') === 'en' ? 'en' : 'mn',
  theme: withinHome ? (localStorage.getItem('ibex-theme') === 'day' ? 'light' : 'dark')
    : (localStorage.getItem('vib-theme') === 'dark' ? 'dark' : 'light'),
});
export const measurementsLabel = ['Хэмжилтүүд', 'Measurements'];
export const inputDataLabel = ['Оролт ба Дата', 'Inputs & Data'];
export const t = (mn, en) => prefs.lang === 'en' ? en : mn;
export const profileLabel = (id, name) => dspProfileName(id, prefs.lang, name);
export const operatingModeLabel = mode => operatingModeName(mode, prefs.lang);
export const metricLabel = row => evidenceName(row, prefs.lang === 'en');
export const formatTime = value => value ? new Intl.DateTimeFormat(prefs.lang === 'en' ? 'en-GB' : 'mn-MN', {
  timeZone: 'Asia/Ulaanbaatar', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(value)) : '—';
export const pretty = (value, digits = 3) => typeof value === 'number'
  ? new Intl.NumberFormat(prefs.lang === 'en' ? 'en-GB' : 'mn-MN', { maximumFractionDigits: digits, useGrouping: true }).format(value)
  : '—';
export const may = role => auth.member?.roles.includes(role) ?? false;
export const key = () => crypto.randomUUID();

let accountRequest;
let preferenceRequest;
let pendingPreferences = {};

export function signInUrl(path = '/') {
  const destination = typeof path === 'string' && /^\/(?![/\\])/.test(path) ? path : '/';
  const returnTo = encodeURIComponent(modulePath(withinHome ? 'workspace.html#' + destination : '#' + destination));
  return (withinHome && !auth.sitesPreview ? '/login' : '/signin-with-chatgpt') + '?return_to=' + returnTo;
}

export function loadAccount() {
  if (virtualMode) return Promise.resolve(auth.member);
  if (accountRequest) return accountRequest;
  if (['guest', 'signed-in'].includes(auth.status)) return Promise.resolve(auth.member);
  auth.status = 'loading';
  accountRequest = fetch(modulePath('api/account'), { method: 'POST', cache: 'no-store' }).then(async response => {
    if (response.status === 401) {
      auth.sitesPreview = response.headers.get('X-IBEX-Vibration-Auth') === 'sites';
      auth.status = 'guest';
      return null;
    }
    if (!response.ok) throw new Error('Account unavailable');
    const profile = await response.json();
    if (!profile.createdAt) throw new Error('Account unavailable');
    configureWorkspace(profile);
    auth.member = profile;
    if (!withinHome) {
      prefs.lang = profile.lang;
      prefs.theme = profile.theme;
    }
    auth.status = 'signed-in';
    return auth.member;
  }).catch(() => {
    auth.status = 'error';
    return null;
  }).finally(() => { accountRequest = null; });
  return accountRequest;
}

export function savePreferences(changes = {}) {
  if (virtualMode) return Promise.resolve();
  Object.assign(pendingPreferences, changes);
  if (preferenceRequest) return preferenceRequest;
  auth.preferenceStatus = 'saving';
  preferenceRequest = (async () => {
    while (Object.keys(pendingPreferences).length) {
      const patch = pendingPreferences;
      pendingPreferences = {};
      try {
        const response = await fetch(modulePath('api/account'), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!response.ok || !(await response.json()).saved) throw new Error('Preferences unavailable');
      } catch {
        pendingPreferences = { ...patch, ...pendingPreferences };
        auth.preferenceStatus = 'error';
        return;
      }
    }
    auth.preferenceStatus = 'saved';
  })().finally(() => { preferenceRequest = null; });
  return preferenceRequest;
}

export function setPreference(field, value) {
  if (prefs[field] === value) return;
  prefs[field] = value;
  if (virtualMode) {
    const url = new URL(location.href);
    url.searchParams.set(field, value);
    history.replaceState(history.state, '', url);
    return;
  }
  if (withinHome) {
    if (field === 'lang') localStorage.setItem('ibex-lang', value);
    if (field === 'theme') localStorage.setItem('ibex-theme', value === 'light' ? 'day' : 'night');
  }
  if (auth.member) void savePreferences({ [field]: value });
  else localStorage.setItem('vib-' + field, value);
}

export async function api(route, opts = {}) {
  requireLive();
  const { body } = opts;
  // Preserve the same JSON boundary as the hosted API for Vue's reactive values.
  const plain = body == null || body instanceof FormData ? body : JSON.parse(JSON.stringify(body));
  try { return await browserApi(route, { ...opts, body: plain }); }
  catch (issue) {
    issue.message = issueText(issue);
    throw issue;
  }
}

const commonIssues = {
  NOT_FOUND: ['Бүртгэл олдсонгүй.', 'The record was not found.'],
  STORAGE_UPGRADE_BLOCKED: ['Өмнөх табыг хаагаад дахин оролдоно уу.', 'Close the older tab and retry the database upgrade.'],
  FIELD_REQUIRED: ['Тэмдэглэсэн талбарыг зөв бөглөнө үү.', 'Complete the marked field.'],
  UNSUPPORTED_FILE: ['Дэмжигдсэн эх файлыг сонгоно уу.', 'Select a supported input file.'],
  FILE_TOO_LARGE: ['Эх файл 128 MiB хүртэл байна.', 'Input files must be no larger than 128 MiB.'],
  STANDARD_SCOPE_MISMATCH: ['Суваг бүрд тохирох хянасан RMS нотолгоо, хүчинтэй калибровк шаардлагатай.', 'Every channel needs eligible reviewed RMS evidence and valid calibration.'],
};
export function issueText(issue) {
  const text = typeof issue === 'string' ? issue : issue?.detail ?? issue?.message;
  const bilingual = text?.split(' / ');
  const labels = dspProfileIssues[issue?.code] ?? measurementIssueLabels[issue?.code] ?? (bilingual?.length === 2 ? bilingual : commonIssues[issue?.code]);
  if (labels) return t(...labels);
  return text ?? t('Үйлдэл тасалдлаа.', 'The operation failed.');
}

export async function waitJob(jobId) {
  for (let tries = 0; tries < 120; tries++) {
    const job = await api('/jobs/' + jobId);
    if (job.status === 'SUCCEEDED') return job;
    if (job.status === 'FAILED' || job.status === 'CANCELED') throw new Error(job.issue ? issueText(job.issue) : t('Ажил цуцлагдсан.', 'Job cancelled.'));
    await new Promise(resolve => setTimeout(resolve, 650));
  }
  throw new Error(t('Ажил үргэлжилж байна. Төлөвөөс дахин шалгана уу.', 'The job is still running. Reopen it from the job list.'));
}

export async function readFile(path) {
  requireLive();
  return (await readBrowserFile(path)).blob;
}

export async function downloadFile(path) {
  requireLive();
  const [route, query] = path.split('?');
  const localized = /^\/(analysis-xlsx|measurement-xlsx)\//.test(route) || /^\/records\/[^/]+\/metadata$/.test(route);
  const params = new URLSearchParams(query);
  if (localized) params.set('lang', prefs.lang);
  const { name, blob } = await readBrowserFile(localized ? route + '?' + params : path);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export const jobKind = type => ({
  IMPORT: t('Өгөгдлийн импорт', 'Data import'), ANALYSIS: t('Шинжилгээ', 'Analysis'), EXPORT: t('Тайлангийн экспорт', 'Report export'),
}[type] ?? type);
export function statusLabel(value) {
  const labels = {
    valid: ['Хүчинтэй', 'Valid'], limited: ['Хязгаарлагдсан', 'Limited'], invalid: ['Алдаатай', 'Invalid'],
    BLOCKED: ['Хүлээгдэж байна', 'Blocked'],
    QUEUED: ['Дараалалд', 'Queued'], RUNNING: ['Тооцоолж байна', 'Running'], SUCCEEDED: ['Дууссан', 'Completed'],
    FAILED: ['Алдаатай', 'Failed'], CANCELED: ['Цуцлагдсан', 'Cancelled'], CANCEL_REQUESTED: ['Цуцалж байна', 'Cancelling'],
    PENDING: ['Хяналт хүлээж байна', 'Pending review'], APPROVE: ['Зөвшөөрсөн', 'Reviewed'],
    AMEND: ['Залруулах', 'Amend'], REMEASURE: ['Дахин хэмжих', 'Remeasure'],
    DRAFT: ['Ноорог', 'Draft'], APPROVED: ['Баталсан', 'Approved'], SUPERSEDED: ['Өмнөх хувилбар', 'Superseded'],
    ACCEPTED: ['Импорт хүлээн авсан', 'Import accepted'], VALIDATING: ['Чанар шалгаж байна', 'Validating'],
    READY: ['Бэлэн', 'Ready'], REJECTED: ['Импортын алдаа', 'Import failed'],
  };
  return labels[value] ? t(...labels[value]) : value;
}
