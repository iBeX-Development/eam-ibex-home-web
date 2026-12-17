<script setup>
import { virtualMode } from './environment.js';
import { Boxes, LogOut } from '@lucide/vue';
import { modulePath, withinHome } from './module-paths.js';
import { computed, nextTick, provide, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { BrainCircuit, LayoutDashboard, FileChartColumn, FlaskConical, FileUp, LogIn, Router as Gateway, Radio, Settings, UserRound } from '@lucide/vue';
import { auth, inputDataLabel, measurementsLabel, may, prefs, setPreference, signInUrl, t } from './client.js';
import V47Icon from './components/V47Icon.vue';

const route = useRoute();
watch(()=>may('operator'),(enabled,_,onCleanup)=>{
  if(!enabled || virtualMode)return;
  let cancelled=false,stop;
  onCleanup(()=>{cancelled=true;stop?.();});
  import('./iot-client.js').then(({startWaveSync})=>{if(!cancelled)stop=startWaveSync();});
},{immediate:true});
const areas = [
  { to: '/analysis', label: ['Спектрийн шинжилгээ', 'Spectrum analysis'], symbol: 'activity' },
  { to: '/import', label: inputDataLabel, icon: FileUp, role: 'operator' },
  { to: '/measurements', label: measurementsLabel, symbol: 'database' },
  { to: '/assets', label: ['Төхөөрөмж', 'Equipment'], symbol: 'cpu' },
  { to: '/bearings', label: ['Холхивчны каталог', 'Bearing catalogue'], symbol: 'library' },
  { to: '/reviews', label: ['Шинжээчийн хяналт', 'Expert review'], symbol: 'clipboard-check' },
  { to: '/overview', label: ['Тойм', 'Overview'], icon: LayoutDashboard },
  { to: '/research', label: ['Датасет ба туршилт', 'Datasets and experiments'], icon: FlaskConical },
  { to: '/iot', label: ['IoT холболт', 'IoT connections'], icon: Gateway },
  { to: '/monitoring', label: ['Мониторинг', 'Monitoring'], icon: Radio },
  { to: '/reports', label: ['Тайлан ба стандарт', 'Reports & standards'], icon: FileChartColumn },
  { to: '/ai-analysis', label: ['AI шинжилгээ', 'AI analysis'], icon: BrainCircuit, role: 'analyst' },
];
const visible = computed(() => areas.filter(area => !area.role || may(area.role)));
const home = computed(() => route.path === '/');
const homeMotionPaused = ref(false);
provide('homeMotionPaused', homeMotionPaused);
const logoBars = [[2, 10, 3], [6, 6, 11], [10, 3, 18], [14, 8, 7], [18, 5, 13], [22, 10, 3]];
const pageName = computed(() => route.meta.label ? t(...route.meta.label) : '');
const adminSettings = computed(() => route.path === '/settings/admin');
const userName = computed(() => auth.member?.name || t('Хэрэглэгч', 'Member'));
const initials = computed(() => userName.value.trim().split(/\s+/).slice(0, 2)
  .map(word => Array.from(word)[0]).join('').toLocaleUpperCase());
const accountMenu = ref(null);
const menuOpen = ref(false);
const menuButton = ref(null);
const currentArea = area => route.path === area.to || route.path.startsWith(area.to + '/') || (route.path === '/standards' && area.to === '/reports');
function areaTarget(area) {
  if (area.to === '/ai-analysis' && route.path.startsWith('/analysis/') && typeof route.params.id === 'string') {
    return { path: area.to, query: { analysis: route.params.id } };
  }
  return area.to;
}
watch(() => route.fullPath, () => {
  menuOpen.value = false;
  if (accountMenu.value) accountMenu.value.open = false;
});
function closeAccountMenu() {
  if (!accountMenu.value?.open) return;
  accountMenu.value.open = false;
  accountMenu.value.querySelector('summary')?.focus();
}
async function closeMenu() {
  if (!menuOpen.value) return;
  menuOpen.value = false;
  await nextTick();
  menuButton.value?.focus();
}
function focusContent(event) {
  event.preventDefault();
  const main = document.getElementById('main-content');
  main?.focus();
  main?.scrollIntoView({ block: 'start' });
}
</script>

<template>
  <div class="workspace" :class="{ 'workspace-landing': home }">
    <a href="#main-content" class="skip-link" @click="focusContent">{{ t('Үндсэн агуулга руу', 'Skip to main content') }}</a>
    <aside v-if="!home" class="sidebar" @keydown.esc="closeMenu">
      <RouterLink to="/" class="brand" aria-label="iBeX Vibration analysis">
        <img :src="modulePath('icons/ibex-vibration.svg')" class="v47-brand-mark" width="37" height="37" alt="">
        <span class="v47-brand-type"><strong>iBeX Vibration analysis</strong><small>intelligently platform</small></span>
      </RouterLink>
      <button ref="menuButton" type="button" class="workspace-menu-toggle" aria-controls="workspace-navigation"
        :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">{{ t('Цэс', 'Menu') }}</button>
      <nav id="workspace-navigation" :class="{ 'workspace-menu-open': menuOpen }" :aria-label="t('Үндсэн цэс', 'Main navigation')">
        <RouterLink v-for="area in visible" :key="area.to" :to="areaTarget(area)"
          :class="{ 'is-active': currentArea(area) }" :aria-current="currentArea(area) ? 'page' : undefined" :title="t(...area.label)">
          <V47Icon v-if="area.symbol" :name="area.symbol"/>
          <component v-else :is="area.icon" :size="17" :stroke-width="2" />
          <span>{{ t(...area.label) }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-foot" :class="{ 'sidebar-foot-open': menuOpen }">
        <RouterLink to="/settings" class="sidebar-settings"
          :aria-current="route.path === '/settings' ? 'page' : adminSettings ? 'location' : undefined">
          <Settings :size="17" :stroke-width="2"/><span>{{ t('Тохиргоо', 'Settings') }}</span>
        </RouterLink>
      </div>
    </aside>
    <div class="workspace-body">
      <header class="topbar">
        <RouterLink v-if="home" class="landing-brand" to="/" aria-label="iBeX Vibration analysis">
          <svg class="landing-brand-mark" :class="{ 'landing-brand-mark-paused': homeMotionPaused }"
            width="36" height="36" viewBox="0 0 37 37" aria-hidden="true" focusable="false">
            <rect width="37" height="37" rx="10" fill="#2867f2"/>
            <g transform="translate(8 8) scale(.875)" fill="none" stroke="#fff" stroke-linecap="round" stroke-width="2">
              <path v-for="([x, y, height], index) in logoBars" :key="x" class="landing-brand-bar"
                :d="'M' + x + ' ' + y + 'v' + height" :style="{ animationDelay: (-index * .17) + 's' }"/>
            </g>
          </svg>
          <strong>iBeX Vibration analysis</strong>
        </RouterLink>
        <div v-else class="topbar-name">
          <RouterLink class="workspace-crumb" to="/"><V47Icon name="house" :size="13"/>{{ t('Ажлын орчин', 'Workspace') }}</RouterLink>
          <V47Icon name="chevron-right" :size="12" class="v47-crumb-separator"/>
          <template v-if="adminSettings">
            <RouterLink class="workspace-crumb" to="/settings">{{ t('Тохиргоо', 'Settings') }}</RouterLink>
            <V47Icon name="chevron-right" :size="12" class="v47-crumb-separator"/>
          </template>
          <span>{{ pageName }}</span>
        </div>
        <div class="topbar-actions">
          <span v-if="virtualMode" class="vbadge vfixed-label">VIRTUAL</span>
          <a v-if="!virtualMode" class="btn small environment-switch" target="_blank" rel="noopener noreferrer"
            :href="modulePath('virtual.html?lang=' + prefs.lang + '&theme=' + prefs.theme + '#/')">
            <Boxes :size="16"/>{{ t('Virtual орчин', 'Virtual mode') }}
          </a>
          <a v-else class="btn small" :href="modulePath(withinHome ? 'workspace.html#/' : '#/')">
            <LogOut :size="15"/>{{ t('Бодит орчин', 'Live workspace') }}
          </a>
          <a v-if="withinHome && !virtualMode" class="btn small" href="/">{{ t('iBeX нүүр', 'iBeX Home') }}</a>
          <div class="v47-preferences" role="group" :aria-label="t('Өдөр, шөнийн горим', 'Colour theme')">
            <button type="button" :aria-pressed="prefs.theme === 'light'" :aria-label="t('Өдрийн горим', 'Light mode')" :title="t('Өдрийн горим', 'Light mode')" @click="setPreference('theme', 'light')"><V47Icon name="sun" :size="16"/></button>
            <button type="button" :aria-pressed="prefs.theme === 'dark'" :aria-label="t('Шөнийн горим', 'Dark mode')" :title="t('Шөнийн горим', 'Dark mode')" @click="setPreference('theme', 'dark')"><V47Icon name="moon" :size="16"/></button>
          </div>
          <div class="v47-preferences" role="group" :aria-label="t('Хэл', 'Language')">
            <button type="button" lang="mn" :aria-pressed="prefs.lang === 'mn'" @click="setPreference('lang', 'mn')">Монгол</button>
            <button type="button" lang="en" :aria-pressed="prefs.lang === 'en'" @click="setPreference('lang', 'en')">English</button>
          </div>
          <RouterLink v-if="virtualMode" to="/settings" class="btn small" :aria-label="t('Тохиргоо', 'Settings')"><Settings :size="16"/></RouterLink>
          <details v-else-if="auth.member" ref="accountMenu" class="account-menu" @keydown.esc.stop="closeAccountMenu">
            <summary class="account-trigger" :aria-label="t('Хэрэглэгчийн цэс', 'Account menu')">
              <span class="account-avatar" aria-hidden="true">{{ initials }}</span>
              <span class="account-title"><strong>{{ userName }}</strong><small>{{ t('Ажлын орчны хэрэглэгч', 'Workspace member') }}</small></span>
              <V47Icon name="chevron-down" :size="13" class="account-chevron"/>
            </summary>
            <div class="account-popover panel">
              <div class="account-identity">
                <strong>{{ userName }}</strong>
                <small v-if="auth.member.email && auth.member.email !== userName">{{ auth.member.email }}</small>
              </div>
              <RouterLink to="/profile" @click="closeAccountMenu">
                <UserRound :size="16"/>{{ t('Миний профайл', 'My profile') }}
              </RouterLink>
              <form :action="modulePath('api/account/sign-out')" method="post" target="_top">
                <button type="submit">{{ t('Гарах', 'Sign out') }}</button>
              </form>
            </div>
          </details>
          <a v-else-if="['guest', 'error'].includes(auth.status)" class="btn small topbar-sign-in"
            :href="signInUrl(route.query.next)" target="_top"><LogIn :size="16"/>{{ t('Нэвтрэх', 'Sign in') }}</a>
        </div>
      </header>
      <slot name="simulator" />
      <main id="main-content" class="content" tabindex="-1"><RouterView :key="$route.path" /></main>
    </div>
  </div>
</template>
