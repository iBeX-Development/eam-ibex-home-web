<script setup>
import { ref, watch, onBeforeUnmount } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { Boxes, Play, Pause, RotateCcw, Presentation, SlidersHorizontal, X, ChevronLeft, ChevronRight } from '@lucide/vue';
import { t } from '../client.js';
import { sim, live, configure, deviceName, enabled, restore, selectAsset, steps, stage, endTour, time, busy } from './session.js';
import { conditions, signs } from './plant.js';

const router=useRouter(), route=useRoute();
const controls=ref(false), confirmReset=ref(false);
let timer;
function go(i){
  controls.value=false;
  confirmReset.value=false;
  if(i>=steps.length){endTour();return;}
  const to=stage(i);
  if(to)router.push(to);
}
function start(){
  sim.autoplay=true;
  go(0);
}
function reset(){
  controls.value=confirmReset.value=false;
  restore();
  router.push('/');
}
watch(()=>route.fullPath,()=>{
  confirmReset.value=false;
  if(sim.tour>=0&&steps[sim.tour][0]!==route.fullPath)endTour();
});
watch(()=>[sim.tour,sim.autoplay,busy.analysis,busy.model,sim.run],()=>{
  clearTimeout(timer);
  if(sim.tour>=0&&sim.autoplay&&!busy.analysis&&!busy.model&&sim.run){
    timer=setTimeout(()=>{
      if(sim.tour===steps.length-1)sim.autoplay=false;
      else go(sim.tour+1);
    },11000);
  }
});
onBeforeUnmount(()=>clearTimeout(timer));
function speedChange(e) {
  configure({rpm:Math.min(3600,Math.max(60,Math.round(Number(e.target.value))))});
  e.target.value=sim.config.rpm;
}
</script>
<template>
  <section class="vbar" aria-label="Virtual">
    <div class="vrow">
      <span class="vbadge"><Boxes :size="17"/> {{t('Virtual орчин','Virtual mode')}}</span>
      <span class="vonly">{{t('Зөвхөн зохиомол өгөгдөл','Synthetic data only')}}</span>
      <button class="vsubject" :aria-expanded="controls" @click="controls=!controls">
        <i class="vdot" :class="{on:sim.run&&live.linked&&sim.config.fault!=='sensor'}"></i>
        {{live.id}} · {{t(...conditions[sim.config.fault])}}
      </button>
      <div class="vspacer"></div>
      <span class="vclock">{{time(sim.elapsed)}}</span>
      <button class="btn small" @click="sim.run=!sim.run" :aria-label="sim.run?t('Загварчлалыг түр зогсоох','Pause simulation'):t('Үргэлжлүүлэх','Resume simulation')" :title="sim.run?t('Түр зогсоох','Pause'):t('Үргэлжлүүлэх','Resume')"><Pause v-if="sim.run" :size="15"/><Play v-else :size="15"/></button>
      <select class="btn small" v-model.number="sim.speed" :aria-label="t('Загварын цагийн хурд','Simulation speed')">
        <option v-for="x in [1,5,10,60]" :key="x" :value="x">{{x}}×</option>
      </select>
      <button class="btn small" :aria-expanded="controls" @click="controls=!controls"><SlidersHorizontal :size="15"/>{{t('Нөхцөл','Scenario')}}</button>
      <button class="btn small" @click="confirmReset=!confirmReset" :title="t('Эхнээс нь','Reset')" :aria-label="t('Эхнээс нь','Reset')"><RotateCcw :size="14"/></button>
      <button class="btn small vstart" v-if="sim.tour<0" @click="start"><Presentation :size="16"/>{{t('Танилцуулга эхлүүлэх','Start walkthrough')}}</button>
    </div>
    <div v-if="confirmReset" class="vrow vsub" role="alert">
      <span>{{t('Энэ хуудсын виртуал өөрчлөлтүүдийг арилгаж, жишээ өгөгдлийг сэргээх үү?','Reset this tab to the original virtual examples?')}}</span>
      <button class="btn small primary" @click="reset">{{t('Сэргээх','Reset')}}</button>
      <button class="btn small" @click="confirmReset=false">{{t('Болих','Cancel')}}</button>
    </div>
    <div v-if="sim.tour>=0" class="vrow vsub vtour">
      <b>{{sim.tour+1}} / {{steps.length}}</b>
      <span class="vtourtext" aria-live="polite">{{ t(...steps[sim.tour].slice(1)) }}</span>
      <button class="btn small" :disabled="!sim.tour" @click="go(sim.tour-1)" :aria-label="t('Өмнөх','Previous')"><ChevronLeft :size="15"/></button>
      <button class="btn small" @click="sim.autoplay=!sim.run||!sim.autoplay;sim.run=true">
        <Pause v-if="sim.autoplay&&sim.run" :size="14"/><Play v-else :size="14"/>
        {{sim.autoplay&&sim.run?t('Түр зогсоох','Pause tour'):t('Автоматаар','Auto play')}}
      </button>
      <button class="btn small primary" @click="go(sim.tour+1)">{{sim.tour===steps.length-1?t('Дуусгах','Finish'):t('Дараах','Next')}}<ChevronRight :size="14"/></button>
      <button class="btn small" :aria-label="t('Танилцуулгаас гарах','Exit walkthrough')" @click="endTour"><X :size="15"/></button>
    </div>
    <div class="vsub" v-if="controls">
      <div class="vcontrols">
        <label class="field">{{t('Төхөөрөмж','Equipment')}}
          <select :value="live.id" @change="endTour();selectAsset(sim.assets.find(a=>a.id===$event.target.value))">
            <option v-for="a in sim.assets" :key="a.id" :value="a.id">{{a.id}} · {{deviceName(a)}}</option>
          </select>
        </label>
        <label class="field">{{t('Ажиллагааны төлөв','Condition')}}
          <select :value="sim.config.fault" :disabled="!enabled" @change="endTour();configure({fault:$event.target.value})">
            <option v-for="(title,id) in conditions" :key="id" :value="id">{{t(...title)}}</option>
          </select>
        </label>
        <label class="field">RPM
          <input type="number" min="60" max="3600" :value="sim.config.rpm" :disabled="!enabled" @change="endTour();speedChange($event)"/>
        </label>
        <label class="field">{{t('Ачаалал','Load')}} · {{sim.config.load}}%
          <input type="range" min="0" max="100" :value="sim.config.load" :disabled="!enabled" @input="endTour();configure({load:+$event.target.value})"/>
        </label>
        <label class="field">{{t('Гэмтлийн эрчим','Severity')}} · {{sim.config.level}}%
          <input type="range" min="0" max="100" :value="sim.config.level" :disabled="!enabled||['sensor','healthy'].includes(sim.config.fault)" @input="endTour();configure({level:+$event.target.value})"/>
        </label>
      </div>
      <div class="vrow" style="margin-top:8px"><span>{{t(...signs[sim.config.fault])}}</span>
        <div class="vspacer"></div>
        <RouterLink class="btn small" to="/monitoring" @click="controls=false">{{t('Мониторинг','Monitoring')}}</RouterLink>
        <RouterLink class="btn small" to="/analysis" @click="controls=false">{{t('Спектр харах','View spectrum')}}</RouterLink>
      </div>
    </div>
  </section>
</template>
