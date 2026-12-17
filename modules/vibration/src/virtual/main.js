import { flowSource } from './flow.js';
import { createApp, h, watchEffect } from 'vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import App from '../App.vue';
import { inputDataLabel, measurementsLabel, auth, prefs } from '../client.js';
import '../style.css';
import '../account-ui.css';

import VirtualBar from './VirtualBar.vue';
import { catalog, tick, stopJobs } from './session.js';
import { withMiningModels } from '../preview/mining/catalogue.js';
import './virtual.css';
import { prompts } from './guide.js';

auth.status='signed-in';
auth.member={ name:'Virtual', roles:['admin','analyst','operator'] };
const page = () => import('./VirtualPage.vue');
const routes = [
  { path: '/', component: () => import('../views/Home.vue'), meta: { label: ['Ажлын орчин', 'Workspace'] } },
  { path: '/overview', component: page, meta: { label: ['Тойм', 'Overview'] } },
  { path: '/assets/:id?', component: page, meta: { label: ['Төхөөрөмж', 'Equipment'] } },
  { path: '/measurements', component: page, meta: { label: measurementsLabel } },
  { path: '/import', component: page, meta: { label: inputDataLabel, role: 'operator' } },
  { path: '/measurements/import', redirect: to => ({ path: '/import', query: to.query }) },
  { path: '/measurements/:id', component: page, meta: { label: ['Хэмжилтийн дэлгэрэнгүй', 'Measurement detail'] } },
  { path: '/analysis/:id?', component: page, meta: { label: ['Спектрийн шинжилгээ', 'Spectrum analysis'] } },
  { path: '/ai-analysis', component: page, meta: { label: ['AI шинжилгээ', 'AI analysis'], role: 'analyst' } },
  { path: '/reviews/:id?', component: page, meta: { label: ['Шинжээчийн хяналт', 'Expert review'] } },
  { path: '/research', component: page, meta: { label: ['Датасет ба туршилт', 'Datasets and experiments'] } },
  { path: '/iot', component: page, meta: { label: ['IoT холболт', 'IoT connections'] } },
  { path: '/monitoring', component: page, meta: { label: ['Мониторинг', 'Monitoring'] } },
  { path: '/bearings', component: page, meta: { label: ['Холхивчны каталог', 'Bearing catalogue'] } },
  { path: '/standards', component: page, meta: { label: ['Стандартын сан', 'Standards library'] } },
  { path: '/reports/:id?', component: page, meta: { label: ['Тайлан ба стандарт', 'Reports & standards'] } },
  { path: '/admin', redirect: '/settings/admin' },
  { path: '/profile', component: page, meta: { label: ['Миний профайл', 'My profile'] } },
  { path: '/settings', component: page, meta: { label: ['Тохиргоо', 'Settings'] },
    beforeEnter: to => to.hash === '#profile' ? '/profile' : true },
  { path: '/settings/admin', component: page, meta: { label: ['Удирдлага', 'Administration'], role: 'admin' } },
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
watchEffect(() => {
  document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.lang = prefs.lang;
});
// Only static reference data is shared. Plant state lives in this tab's memory.
withMiningModels([]).then(rows=>{catalog.value=rows;}).catch(()=>{catalog.value=[];});
let clock;
function start(){ clearInterval(clock);clock=setInterval(tick,1000); }
window.addEventListener('pagehide',()=>{clearInterval(clock);stopJobs();});
window.addEventListener('pageshow',event=>{if(event.persisted)window.location.reload();});
start();
createApp({render:()=>h(App,{}, {simulator:()=>h(VirtualBar)})}).provide('virtualPrompts',prompts).provide('flowSource',flowSource).use(router).mount('#app');
