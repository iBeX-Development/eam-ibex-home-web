<script setup>
import { auth, formatTime, t } from '../client.js';

const roles = {
  viewer: ['Уншигч', 'Viewer'], operator: ['Оператор', 'Operator'],
  analyst: ['Шинжээч', 'Analyst'], admin: ['Админ', 'Administrator'],
};
</script>

<template>
  <section v-if="auth.member" class="user-settings stack">
    <header class="page-head"><h1>{{ t('Миний профайл', 'My profile') }}</h1></header>
    <article class="panel">
      <dl class="account-facts">
        <div><dt>{{ t('Нэр', 'Name') }}</dt><dd>{{ auth.member.name || '—' }}</dd></div>
        <div><dt>{{ t('Имэйл', 'Email') }}</dt><dd>{{ auth.member.email || '—' }}</dd></div>
        <div><dt>{{ t('Эрх', 'Access') }}</dt><dd>{{ auth.member.owner ? t('Эзэмшигч', 'Owner') : t(...roles[auth.member.role]) }}</dd></div>
        <div><dt>{{ t('Бүртгүүлсэн', 'Registered') }}</dt><dd>{{ formatTime(auth.member.createdAt) }}</dd></div>
      </dl>
    </article>
    <article class="panel stack compact">
      <h2>{{ t('Сүүлийн нэвтрэлтүүд', 'Recent sign-ins') }}</h2>
      <ul class="account-sign-ins">
        <li v-for="(entry, index) in auth.member.signIns" :key="index">
          <time :datetime="entry.signedInAt">{{ formatTime(entry.signedInAt) }}</time>
        </li>
      </ul>
    </article>
  </section>
</template>
