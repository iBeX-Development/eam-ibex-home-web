<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { BrainCircuit, FlaskConical } from '@lucide/vue';
import { algorithms } from '../research/field-models.js';
import { pretty,t } from '../client.js';
import { conditions, signs } from './plant.js';
import { sim, ml, busy, compute, results, enabled, label, subject, saved, decide } from './session.js';
const route=useRoute();
const research=computed(()=>route.path==='/research');
const first=computed(()=>ml.value?.scores?.[0]);
</script>
<template>
  <div class="panel vpad">
    <div class="vrow">
      <FlaskConical v-if="research" :size="22"/><BrainCircuit v-else :size="22"/>
      <h2>{{research?t('Долоон төлөвийн сургалтын багц','Seven-class training set'):t('Виртуал дохионы үнэлгээ','Synthetic signal assessment')}}</h2>
      <div class="vspacer"></div>
      <select class="control" v-model="sim.algorithm" :aria-label="t('Загвар','Model')"><option v-for="(name,id) in algorithms" :key="id" :value="id">{{name}}</option></select>
      <button class="btn primary small" v-if="research" :disabled="busy.model||!enabled" @click="compute('train')">{{t('Дахин сургах','Retrain')}}</button>
    </div>
    <p class="vmuted">{{t('Сонгосон хурд, ачаалалд ойролцоо нөхцөлөөр 56 тусдаа X дохио үүсгэнэ. Үнэлж буй бичлэгийг сургалтад оруулахгүй.','56 separate X signals are generated near the selected speed and load. The test capture is excluded from training.')}}</p>
    <template v-if="ml">
      <div v-if="research" class="vstats">
        <div v-for="item in [[t('Төлөв','Classes'),ml.split.labels.length],[t('Бүлэг','Groups'),ml.split.groups],[t('Сургалт','Train'),ml.split.train],[t('Хяналт','Validation'),ml.split.holdout]]" :key="item[0]"><small>{{item[0]}}</small><strong>{{item[1]}}</strong></div>
      </div>
      <div v-if="research" class="vtable"><table>
        <thead><tr><th>{{t('Загвар','Model')}}</th><th>{{t('Зөв ангилалт','Accuracy')}}</th><th>Macro F1</th><th></th></tr></thead>
        <tbody><tr v-for="model in ml.models" :key="model.id"><td>{{algorithms[model.id]}}</td><td>{{pretty(100*model.metrics.accuracy,1)}}%</td><td>{{pretty(model.metrics.macroF1)}}</td>
          <td><button class="btn small" :class="{vactive:sim.algorithm===model.id}" @click="sim.algorithm=model.id">{{sim.algorithm===model.id?t('Сонгосон','Selected'):t('Сонгох','Select')}}</button></td>
        </tr></tbody></table></div>
      <div v-if="!research&&first">
        <div class="vstrip"><strong>{{t('Загварын таамаг','Prediction')}} · {{t(...conditions[first.label])}}</strong> &nbsp; / &nbsp; {{t('Өгсөн нөхцөл','Injected condition')}} · {{label(subject)}}</div>
        <div class="vline" v-for="s in ml.scores" :key="s.label"><span>{{t(...conditions[s.label])}}</span><meter min="0" max="1" :value="s.value"></meter><strong>{{pretty(s.value*100,1)}}%</strong></div>
        <p class="vmuted">{{t('Хувь нь тухайн загварын харьцангуй оноо. Гэмтэл батлагдсан магадлал гэж үзэхгүй.','Percentages show relative model scores. They do not establish a fault probability.')}}</p>
      </div>
      <div v-if="!first" class="flash warn">{{t('Энэ нөхцөл долоон ангиллын сургалтын багцад байхгүй тул ангиллын таамаг гаргахгүй.','This scenario is outside the seven trained classes. No classification is shown.')}}</div>
      <p v-if="!research">{{t(...signs[subject.fault])}} <span v-if="results.length">X · {{pretty(results[0].peak?.frequency)}} Hz · {{pretty(results[0].peak?.value)}} m/s² peak.</span></p>
    </template>
    <p class="vmuted">{{t('Загвар дотоодод ажиллана. Тайлбар нь сургалтын жишээ. Гадаад LLM болон API түлхүүр ашиглахгүй.','Models run locally. Explanations are scripted teaching notes. No external LLM or API key is used.')}}</p>
    <div class="vrow" v-if="sim.tour===8&&saved&&first">
      <template v-if="saved.decision==='pending'">
        <strong>{{t('Шинжээчийн шийдвэр','Review decision')}}</strong>
        <button class="btn small" @click="decide('approved',t('Виртуал туршилтын үр дүнг нягтлав.','Reviewed the virtual test.'))">{{t('Зөвшөөрөх','Approve')}}</button>
        <button class="btn small" @click="decide('returned','')">{{t('Давтан хэмжүүлэх','Request retake')}}</button>
      </template>
      <span v-else>{{t('Шийдвэр хадгалагдлаа.','Decision saved.')}}</span>
    </div>
    <div class="vrow">
      <RouterLink class="btn small" to="/analysis">FFT / PSD</RouterLink>
      <RouterLink class="btn small" :to="research?'/ai-analysis':'/research'">{{research?t('AI шинжилгээ','AI analysis'):t('Датасет ба туршилт','Datasets and experiments')}}</RouterLink>
      <RouterLink class="btn primary small" to="/reviews">{{t('Шинжээчийн хяналт','Expert review')}} →</RouterLink>
    </div>
  </div>
</template>
