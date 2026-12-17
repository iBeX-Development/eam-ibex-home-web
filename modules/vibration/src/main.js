import { flowSource } from './flow/live.js';
import { createApp, watchEffect } from 'vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import App from './App.vue';
import { inputDataLabel, measurementsLabel, loadAccount, may, prefs } from './client.js';
import './style.css';
import './account-ui.css';
import './virtual-launcher.css';

const routes = [
  { path: '/', component: () => import('./views/Home.vue'), meta: { label: ['Ажлын орчин', 'Workspace'] } },
  { path: '/overview', component: () => import('./views/Overview.vue'), meta: { label: ['Тойм', 'Overview'] } },
  { path: '/assets/:id?', component: () => import('./views/Assets.vue'), meta: { label: ['Төхөөрөмж', 'Equipment'] } },
  { path: '/measurements', component: () => import('./views/Measurements.vue'), meta: { label: measurementsLabel } },
  { path: '/import', component: () => import('./views/Import.vue'), meta: { label: inputDataLabel, role: 'operator' } },
  { path: '/measurements/import', redirect: to => ({ path: '/import', query: to.query }) },
  { path: '/measurements/:id', component: () => import('./views/Record.vue'), meta: { label: ['Хэмжилтийн дэлгэрэнгүй', 'Measurement detail'] } },
  { path: '/analysis/:id?', component: () => import('./views/Analysis.vue'), meta: { label: ['Спектрийн шинжилгээ', 'Spectrum analysis'] } },
  { path: '/ai-analysis', component: () => import('./views/AiAnalysis.vue'), meta: { label: ['AI шинжилгээ', 'AI analysis'], role: 'analyst' } },
  { path: '/reviews/:id?', component: () => import('./views/Reviews.vue'), meta: { label: ['Шинжээчийн хяналт', 'Expert review'] } },
  { path: '/research', component: () => import('./views/Research.vue'), meta: { label: ['Датасет ба туршилт', 'Datasets and experiments'] } },
  { path: '/iot', component: () => import('./views/Iot.vue'), meta: { label: ['IoT холболт', 'IoT connections'] } },
  { path: '/monitoring', component: () => import('./views/Monitoring.vue'), meta: { label: ['Мониторинг', 'Monitoring'] } },
  { path: '/bearings', component: () => import('./views/BearingCatalogue.vue'), meta: { label: ['Холхивчны каталог', 'Bearing catalogue'] } },
  { path: '/standards', component: () => import('./views/ReferenceLibrary.vue'), meta: { label: ['Стандартын сан', 'Standards library'] } },
  { path: '/reports/:id?', component: () => import('./views/Reports.vue'), meta: { label: ['Тайлан ба стандарт', 'Reports & standards'] } },
  { path: '/admin', redirect: '/settings/admin' },
  { path: '/profile', component: () => import('./views/Profile.vue'), meta: { label: ['Миний профайл', 'My profile'] } },
  { path: '/settings', component: () => import('./views/Settings.vue'), meta: { label: ['Тохиргоо', 'Settings'] },
    beforeEnter: to => to.hash === '#profile' ? '/profile' : true },
  { path: '/settings/admin', component: () => import('./views/Admin.vue'), meta: { label: ['Удирдлага', 'Administration'], role: 'admin' } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];
const router = createRouter({
  history: createWebHashHistory(), routes,
  scrollBehavior(to, from, saved) {
    if (saved) return saved;
    if (to.hash) return { el: to.hash, top: 80 };
    if (to.path !== from.path || (to.path === '/' && to.query.flow !== from.query.flow)) return { top: 0 };
  },
});
router.beforeEach(async to => {
  if (to.path === '/') return true;
  if (!await loadAccount()) return { path: '/', query: { next: to.fullPath } };
  if (to.meta.role && !may(to.meta.role)) return '/overview';
  return true;
});
watchEffect(() => {
  document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.lang = prefs.lang;
});
window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
void loadAccount();
createApp(App).provide('flowSource',flowSource).use(router).mount('#app');
