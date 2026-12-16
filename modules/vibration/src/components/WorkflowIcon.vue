<script setup>
defineProps({ name: { type: String, required: true } });
const rollers = [[32, 19], [41, 23], [45, 32], [41, 41], [32, 45], [23, 41], [19, 32], [23, 23]];
</script>

<template>
  <svg viewBox="0 0 64 64" class="workflow-icon" aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="name === 'iot'">
      <rect x="9" y="35" width="46" height="18" rx="5" class="flow-art-layer"/>
      <path d="M15 44h9m11 0h1m5 0h1m5 0h1M32 35v-8"/>
      <circle cx="32" cy="25" r="2.6"/>
      <path d="M24 19a10 10 0 0 1 16 0M18 14a18 18 0 0 1 28 0" class="flow-art-detail"/>
      <path d="M12 9a27 27 0 0 1 40 0" opacity=".45"/>
    </g>
    <g v-else-if="name === 'input'">
      <path d="M10 29v18a9 9 0 0 0 9 9h26" opacity=".45"/>
      <path class="flow-art-layer" d="M18 10h20l9 9v32H18z"/>
      <path d="M38 10v10h9m-25 20h5l4-7 4 9 3-5h5"/>
      <path class="flow-art-detail" d="M31 31V21m-4 4 4-4 4 4"/>
    </g>
    <g v-else-if="name === 'quality'">
      <path class="flow-art-layer" d="m32 10 17 6v13c0 10-7 18-17 25-10-7-17-15-17-25V16Z"/>
      <path d="M20 19v10c0 7 4 14 12 20" opacity=".46"/>
      <path class="flow-art-detail" stroke-width="3.2" d="m24 32 5 5 12-13"/>
      <path d="M53 17h4m-2-2v4M7 41h5m-2.5-2.5v5" opacity=".55"/>
    </g>
    <g v-else-if="name === 'measurements'">
      <path class="flow-art-layer" d="M12 20v25c0 5 8 9 20 9s20-4 20-9V20"/>
      <ellipse class="flow-art-paper" cx="32" cy="20" rx="20" ry="8"/>
      <path d="M12 31c0 5 8 9 20 9s20-4 20-9M12 39c0 5 8 9 20 9s20-4 20-9" opacity=".65"/>
      <path class="flow-art-detail" d="M22 19h5l3-4 3 7 3-3h7"/>
    </g>
    <g v-else-if="name === 'analysis'">
      <rect class="flow-art-layer" x="9" y="11" width="46" height="42" rx="6"/>
      <path d="M17 20v25h30"/>
      <path d="M17 28h30m-30 8h30" opacity=".32"/>
      <path class="flow-art-detail" stroke-width="2.7" d="M20 42h4l3-6 3 5 4-18 4 17 3-8 3 10h4"/>
      <circle class="flow-art-paper" cx="34" cy="23" r="2.8"/>
      <path d="M38 18h8" opacity=".6"/>
    </g>
    <g v-else-if="name === 'review'">
      <rect class="flow-art-layer" x="14" y="14" width="30" height="40" rx="3"/>
      <rect class="flow-art-paper" x="22" y="10" width="13" height="7" rx="2"/>
      <path d="m20 25 2 2 4-5m-6 13 2 2 4-5m4-7h7m-14 19h7"/>
      <circle class="flow-art-paper flow-art-detail" cx="44" cy="38" r="9"/>
      <path class="flow-art-detail" stroke-width="3.3" d="m50 45 7 8"/>
    </g>
    <g v-else-if="name === 'report'">
      <path class="flow-art-paper" d="M13 16h26l9 8v30H13Z" opacity=".65"/>
      <path class="flow-art-layer" d="M19 10h23l8 9v30H19Z"/>
      <path d="M42 10v10h8M25 29h9m-9-5h8"/>
      <path class="flow-art-detail" stroke-width="2.8" d="M26 42v-5m6 5v-8m6 8V31m6 11V27"/>
    </g>
    <g v-else-if="name === 'equipment'">
      <rect class="flow-art-layer" x="14" y="19" width="30" height="22" rx="5"/>
      <path d="M14 27H9v8h5m30-8h9v6h-9M19 45h20m-17-5-3 5m17-5 3 5M20 23v13m6-13v13m6-13v13m6-13v13"/>
      <circle class="flow-art-paper" cx="46" cy="17" r="5"/>
      <circle class="flow-art-dot" cx="46" cy="17" r="1.7"/>
    </g>
    <g v-else-if="name === 'datasets'">
      <path class="flow-art-layer" d="m8 22 17-9 17 9-17 9Z"/>
      <path d="m8 30 17 9 10-5M8 38l17 9 8-4m7-24h13"/>
      <path class="flow-art-paper" d="M43 19v10l-7 13a4 4 0 0 0 4 6h13a4 4 0 0 0 4-6l-7-13V19"/>
      <path class="flow-art-dot" d="M40 40h13l2 4a2 2 0 0 1-2 2H40a2 2 0 0 1-2-2Z"/>
    </g>
    <g v-else-if="name === 'catalogue'">
      <circle class="flow-art-layer" cx="32" cy="32" r="23"/>
      <circle class="flow-art-paper" cx="32" cy="32" r="17"/>
      <circle class="flow-art-layer" cx="32" cy="32" r="9"/>
      <circle class="flow-art-paper" cx="32" cy="32" r="5.3"/>
      <circle v-for="([x, y], index) in rollers" :key="index" class="flow-art-dot" :cx="x" :cy="y" r="2.05"/>
    </g>
    <g v-else-if="name === 'standards'">
      <path class="flow-art-layer" d="M32 20c-4-5-12-7-20-5v31c8-2 16 0 20 5 4-5 12-7 20-5V15c-8-2-16 0-20 5Z"/>
      <path d="M32 20v31m-13-27h7m-7 6h7m-7 6h7m12 6h7"/>
      <path class="flow-art-dot" d="M41 16v16l3-2 3 2V15Z"/>
    </g>
    <g v-else-if="name === 'overview'">
      <rect class="flow-art-layer" x="9" y="13" width="46" height="39" rx="5"/>
      <path d="M9 22h46M16 17h1m4 0h1m4 0h1"/>
      <rect class="flow-art-paper" x="16" y="29" width="12" height="16" rx="2"/>
      <path class="flow-art-detail" stroke-width="2.6" d="M34 44v-4m5 4V34m5 10V30m5 14V31"/>
    </g>
    <g v-else-if="name === 'monitoring'">
      <rect class="flow-art-layer" x="9" y="12" width="46" height="35" rx="5"/>
      <path d="M32 47v6m-11 0h22M17 21v18h31" opacity=".8"/>
      <path class="flow-art-detail" stroke-width="2.8" d="m18 35 7-5 6 3 6-10 9 2"/>
      <circle class="flow-art-paper" cx="25" cy="30" r="2"/>
      <circle class="flow-art-paper" cx="37" cy="23" r="2"/>
      <circle class="flow-art-paper" cx="46" cy="25" r="2"/>
    </g>
    <g v-else-if="name === 'excel'">
      <path class="flow-art-layer" d="M15 10h23l9 8v35H15Z"/>
      <path d="M38 10v9h9M21 23h4m-4 4h19v15H21Zm0 5h19m-19 5h19m-13-10v15m7-15v15"/>
      <circle class="flow-art-paper" cx="46" cy="46" r="11"/>
      <path class="flow-art-detail" d="M46 40v9m-4-4 4 4 4-4"/>
    </g>
    <g v-else-if="name === 'admin'">
      <path class="flow-art-layer" d="m31 9 18 7v13c0 11-8 19-18 26-10-7-18-15-18-26V16Z"/>
      <rect class="flow-art-paper" x="24" y="29" width="14" height="12" rx="3"/>
      <path class="flow-art-detail" d="M27 29v-4a4 4 0 0 1 8 0v4m-4 4v4"/>
      <path d="M50 44h7m-7 6h6" opacity=".65"/>
    </g>
  </svg>
</template>
