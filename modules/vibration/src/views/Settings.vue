<script setup>
import { Settings2 } from '@lucide/vue';
import { auth, may, prefs, savePreferences, setPreference, t } from '../client.js';
import { version } from '../build-info.js';
import AiSettings from '../components/AiSettings.vue';
</script>

<template>
  <section v-if="auth.member" class="user-settings stack">
    <header class="page-head">
      <h1>{{ t('Тохиргоо', 'Settings') }}</h1>
      <div class="row"><RouterLink class="btn small" to="/iot">{{ t('IoT холболт','IoT connections') }}</RouterLink><RouterLink v-if="may('admin')" class="btn small" to="/settings/admin">
        <Settings2 :size="16" aria-hidden="true"/>{{ t('Удирдлага', 'Administration') }}
      </RouterLink>
      </div>
    </header>
    <article class="panel stack compact">
      <h2>{{ t('Хэл ба харагдац', 'Language and appearance') }}</h2>
      <div class="fields">
        <label class="field"><span>{{ t('Хэл', 'Language') }}</span>
          <select :value="prefs.lang" @change="setPreference('lang', $event.target.value)">
            <option value="mn" lang="mn">Монгол</option><option value="en" lang="en">English</option>
          </select>
        </label>
        <label class="field"><span>{{ t('Өдөр, шөнийн горим', 'Colour theme') }}</span>
          <select :value="prefs.theme" @change="setPreference('theme', $event.target.value)">
            <option value="light">{{ t('Өдрийн горим', 'Light mode') }}</option>
            <option value="dark">{{ t('Шөнийн горим', 'Dark mode') }}</option>
          </select>
        </label>
      </div>
      <p v-if="auth.preferenceStatus === 'saving'" class="muted" role="status">{{ t('Хадгалж байна…', 'Saving…') }}</p>
      <p v-if="auth.preferenceStatus === 'saved'" class="muted" role="status">{{ t('Тохиргоо хадгалагдсан.', 'Preferences saved.') }}</p>
      <div v-if="auth.preferenceStatus === 'error'" class="row" role="alert">
        <span>{{ t('Тохиргоо хадгалагдсангүй.', 'Preferences could not be saved.') }}</span>
        <button type="button" class="btn small" @click="savePreferences()">{{ t('Дахин оролдох', 'Retry') }}</button>
      </div>
    </article>
    <AiSettings v-if="may('analyst')"/>
    <small class="muted">iBeX Vibration analysis · v{{ version }}</small>
  </section>
</template>
