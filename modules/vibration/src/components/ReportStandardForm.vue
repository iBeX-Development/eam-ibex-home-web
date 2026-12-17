<script setup>
import { t } from '../client.js';
import StandardResults from './StandardResults.vue';
import { assessmentStates } from '../preview/standard-assessment.js';
const standard=defineModel();
const props=defineProps(['preview','references','message','ready']);
defineEmits(['refresh']);
function changeMode(mode) {
  standard.value=mode==='general'?null:{automatic:mode==='auto',outcome:'not_assessed',source:'',clause:'',scope:'',comparison:'',evidenceIds:[]};
}
function pickStandard() {
  const item=props.references.find(r=>r.id===standard.value.referenceId);
  standard.value.source=item?[item.code,item.edition,item.title].join(' · ').slice(0,180):'';
  standard.value.clause=item?.clause?.slice(0,100)||'';
  standard.value.scope=item?[item.equipment,item.regime,item.metric,item.unit,item.band].filter(Boolean).join(' · ').slice(0,400):'';
}
</script>
<template>
  <fieldset class="stack compact">
    <legend>{{ t('Стандартын үнэлгээ','Standards assessment') }}</legend>
    <label class="field"><span>{{ t('Тайлангийн төрөл','Report type') }}</span>
      <select :value="!standard?'general':standard.automatic?'auto':'note'" @change="changeMode($event.target.value)">
        <option value="general">{{ t('Ерөнхий тайлан · Стандартын үнэлгээгүй','General report · No standards assessment') }}</option>
        <option value="auto">{{ t('Суваг бүрээр RMS үнэлэх','Evaluate RMS for every channel') }}</option>
        <option value="note">{{ t('Үнэлээгүй шалтгаан тэмдэглэх','Record why the standard was not assessed') }}</option>
      </select>
    </label>
    <template v-if="standard?.automatic">
      <p class="muted">{{ t('Тохирох идэвхтэй заалт бүрийн бүх утгыг шалгана. Аль нэг нь хязгаараас давбал нийт дүн «Хангаагүй» гарна.','All measurements under each applicable rule are checked. Any exceedance fails the assessment.') }}</p>
      <p v-if="!ready" class="flash warn">{{ t('Эхлээд шинжилгээ бүрд батлах шийдвэр сонгоно уу.','Select approvals for all analyses first.') }}</p>
      <p v-else-if="message" role="alert" class="flash warn">{{ message }}</p>
      <StandardResults v-else-if="preview" :result="preview"/>
      <small v-else role="status">{{ t('Шалгаж байна…','Checking…') }}</small>
      <div class="row">
        <button type="button" class="btn small" :disabled="!ready" @click="$emit('refresh')">{{ t('Дахин шалгах','Recheck') }}</button>
        <RouterLink class="link" to="/standards">{{ t('Стандартын сан','Standards library') }}</RouterLink>
      </div>
    </template>
    <div v-else-if="standard" class="fields">
      <label class="field"><span>{{ t('Сангаас сонгох','Library reference') }}</span>
        <select v-model="standard.referenceId" @change="pickStandard">
          <option :value="undefined">{{ t('Гараар оруулах','Enter manually') }}</option>
          <option v-if="standard.reference && !references.some(r=>r.id===standard.referenceId)" :value="standard.reference.id">{{ standard.reference.code }} · v{{ standard.reference.version }}</option>
          <option v-for="item in references" :key="item.id" :value="item.id">{{ item.code }} · {{ item.edition }} · {{ item.clause }} · v{{ item.version }}</option>
        </select>
      </label>
      <label class="field"><span>{{ t('Төлөв','Status') }}</span>
        <select v-model="standard.outcome"><option v-for="state in ['not_assessed','out_of_scope']" :key="state" :value="state">{{ t(...assessmentStates[state]) }}</option></select>
      </label>
      <label class="field"><span>{{ t('Баримт бичиг ба хэвлэл', 'Document and edition') }}</span><input v-model.trim="standard.source" :readonly="!!standard.referenceId" required maxlength="180"></label>
      <label class="field"><span>{{ t('Заалт / хүснэгт', 'Clause / table') }}</span><input v-model.trim="standard.clause" :readonly="!!standard.referenceId" required maxlength="100"></label>
      <label class="field"><span>{{ t('Төхөөрөмж, цэг ба ажиллах горим', 'Equipment, point and operating condition') }}</span><textarea v-model.trim="standard.scope" required maxlength="400"/></label>
      <label class="field"><span>{{ t('Үнэлээгүй шалтгаан', 'Reason for not assessing') }}</span><textarea v-model.trim="standard.comparison" required maxlength="900"/></label>
    </div>
  </fieldset>
</template>
