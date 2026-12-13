<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Check, KeyRound } from '@lucide/vue';
import { formatTime, t } from '../client.js';
import { aiMessage, aiRequest } from '../ai-client.js';

const config = ref(null);
const providers = ref([]);
const available = ref(false);
const operation = ref('load');
const provider = ref('');
const model = ref('');
const apiKey = ref('');
const models = ref([]);
const partial = ref(false);
const confirmRemove = ref(false);
const issue = ref(null);
const status = ref('');
const controller = new AbortController();
const service = computed(() => providers.value.find(item => item.id === provider.value));
const canReuse = computed(() => config.value?.provider === provider.value && !config.value?.needsKey);
const canConnect = computed(() => available.value && !operation.value && service.value && (apiKey.value.trim() || canReuse.value));

function setConfig(value) {
  config.value = value;
  provider.value = providers.value.some(item => item.id === value?.provider) ? value.provider : '';
  model.value = provider.value ? value.model : '';
  apiKey.value = '';
}

async function perform(name, work) {
  operation.value = name;
  issue.value = null;
  status.value = '';
  try { await work(); }
  catch (error) { if (!controller.signal.aborted) issue.value = error; }
  finally { operation.value = ''; }
}

function load() {
  return perform('load', async () => {
    const result = await aiRequest('settings/status', {}, controller.signal);
    providers.value = result.providers;
    available.value = result.available;
    setConfig(result.config);
    models.value = [];
    partial.value = false;
    confirmRemove.value = false;
  });
}
onMounted(load);
onBeforeUnmount(() => { controller.abort(); apiKey.value = ''; });

function chooseProvider() {
  apiKey.value = '';
  model.value = canReuse.value ? config.value.model : '';
  models.value = [];
  partial.value = false;
  issue.value = null;
  status.value = '';
}

const request = () => ({
  provider: provider.value, apiKey: apiKey.value.trim(), revision: config.value?.revision ?? null, requestId: crypto.randomUUID(),
});

function discover() {
  if (!canConnect.value) return;
  return perform('models', async () => {
    const result = await aiRequest('settings/models', request(), controller.signal);
    models.value = result.models;
    partial.value = result.partial;
    status.value = models.value.length ? 'models' : 'no-models';
  });
}
function save() {
  if (!canConnect.value || !model.value.trim()) return;
  return perform('save', async () => {
    const result = await aiRequest('settings/save', { ...request(), model: model.value.trim() }, controller.signal);
    setConfig(result.config);
    status.value = 'saved';
  });
}
function remove() {
  if (!config.value || operation.value) return;
  return perform('remove', async () => {
    await aiRequest('settings/remove', { revision: config.value.revision }, controller.signal);
    setConfig(null);
    chooseProvider();
    confirmRemove.value = false;
    status.value = 'removed';
  });
}
</script>

<template>
  <article class="panel stack compact" aria-labelledby="ai-settings-title">
    <h2 id="ai-settings-title" class="row"><KeyRound :size="16"/> {{ t('AI ба LLM', 'AI & LLM') }}</h2>
    <p class="muted">{{ t('Дүгнэлтэд ашиглах үйлчилгээ үзүүлэгч, API түлхүүр, текст үүсгэх загварыг сонгоно уу.', 'Choose a provider, API key and text generation model for report conclusions.') }}</p>
    <p v-if="operation === 'load'" role="status" class="muted">{{ t('Уншиж байна…', 'Loading…') }}</p>
    <div v-if="issue" class="flash error" role="alert">{{ aiMessage(issue) }}</div>
    <button v-if="issue && (!available || issue.code === 'AI_SETTINGS_CHANGED')" type="button" class="btn small" :disabled="!!operation" @click="load">{{ t('Дахин ачаалах', 'Reload') }}</button>
    <p v-if="!available && providers.length" class="flash warn">{{ t('AI тохиргооны хадгалалт түр боломжгүй байна.', 'AI settings storage is currently unavailable.') }}</p>
    <div v-if="config" class="row" aria-live="polite">
      <Check v-if="!config.needsKey" :size="15"/>
      <strong>{{ config.providerName }} · {{ config.model }}</strong>
      <small v-if="config.needsKey" class="muted">{{ t('API холболтоо шинэчилнэ үү.', 'Update your API connection.') }}</small>
      <small v-else class="muted">{{ t('Холболт шалгасан', 'Connection tested') }} · {{ formatTime(config.updatedAt) }}</small>
    </div>
    <form v-if="available" class="stack compact" @submit.prevent="save">
      <div class="fields">
        <label class="field">
          <span>{{ t('Үйлчилгээ үзүүлэгч', 'Provider') }}</span>
          <select v-model="provider" required :disabled="!!operation" @change="chooseProvider">
            <option value="" disabled>{{ t('Сонгох', 'Select') }}</option>
            <option v-for="item in providers" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <label class="field">
          <span>{{ t('API түлхүүр', 'API key') }}</span>
          <input v-model="apiKey" type="password" maxlength="1024" autocomplete="new-password" spellcheck="false"
            :required="!canReuse" :disabled="!!operation || !provider"
            :placeholder="canReuse ? t('Түлхүүр хадгалагдсан', 'Key saved') : ''">
        </label>
      </div>
      <label v-if="service" class="field">
        <span>{{ t('API хаяг', 'API endpoint') }}</span>
        <input :value="service.endpoint" readonly>
      </label>
      <div v-if="service" class="row">
        <button type="button" class="btn small" :disabled="!canConnect" @click="discover">
          {{ operation === 'models' ? t('Жагсаалт авч байна…', 'Loading models…') : t('Загварын жагсаалт авах', 'Load models') }}
        </button>
        <small v-if="partial || status === 'no-models'" class="muted">{{ t('Жагсаалтад байхгүй загварын ID-г гараар оруулна уу.', 'Enter the ID of an unlisted model manually.') }}</small>
      </div>
      <div v-if="service" class="fields">
        <label v-if="models.length" class="field">
          <span>{{ t('Загварын жагсаалт', 'Available models') }}</span>
          <select :value="models.includes(model) ? model : ''" :disabled="!!operation" @change="model = $event.target.value">
            <option value="" disabled>{{ t('Загвар сонгох', 'Select a model') }}</option>
            <option v-for="item in models" :key="item" :value="item">{{ item }}</option>
          </select>
        </label>
        <label class="field">
          <span>{{ t('Загварын ID', 'Model ID') }}</span>
          <input v-model.trim="model" maxlength="160" required :disabled="!!operation" autocomplete="off" spellcheck="false">
          <small>{{ t('Жагсаалтаас сонгох эсвэл үйлчилгээ үзүүлэгчийн загварын ID-г оруулна уу.', 'Select from the list or enter the provider’s model ID.') }}</small>
        </label>
      </div>
      <div class="row">
        <button v-if="service" type="submit" class="btn primary" :disabled="!canConnect || !model">
          {{ operation === 'save' ? t('Шалгаж байна…', 'Testing…') : t('Холболт шалгаж хадгалах', 'Test and save connection') }}
        </button>
        <button v-if="config && !confirmRemove" type="button" class="btn" :disabled="!!operation" @click="confirmRemove = true">{{ t('Холболт салгах', 'Disconnect') }}</button>
        <small v-if="service" class="muted">{{ t('Шалгалтаар загварт богино туршилтын хүсэлт илгээнэ.', 'Testing sends a short request to the model.') }}</small>
      </div>
    </form>
    <button v-if="config && !confirmRemove && !available" type="button" class="btn" :disabled="!!operation" @click="confirmRemove = true">{{ t('Холболт салгах', 'Disconnect') }}</button>
    <div v-if="confirmRemove" class="row">
      <span>{{ t('Хадгалсан холболт, API түлхүүрийг устгах уу?', 'Remove this connection and its saved API key?') }}</span>
      <button type="button" class="btn" :disabled="!!operation" @click="remove">{{ t('Устгах', 'Remove') }}</button>
      <button type="button" class="btn small" :disabled="!!operation" @click="confirmRemove = false">{{ t('Болих', 'Cancel') }}</button>
    </div>
    <p v-if="status === 'saved'" class="muted" role="status">{{ t('AI холболт хадгалагдлаа.', 'AI connection saved.') }}</p>
    <p v-if="status === 'removed'" class="muted" role="status">{{ t('AI холболтыг салгалаа.', 'AI connection removed.') }}</p>
  </article>
</template>
