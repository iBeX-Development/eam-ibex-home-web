<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Plotly from 'plotly.js-basic-dist-min';
import { prefs } from '../client.js';
import { labelPositions } from '../preview/chart-harmonics.js';

const props = defineProps({
  traces: { type: Array, default: () => [] },
  shapes: { type: Array, default: () => [] },
  markers: { type: Array, default: () => [] },
  domain: { type: Array, default: () => [] },
  axisRange: { type: Object, default: () => ({}) },
  xTitle: String, yTitle: String, viewKey: String, axisType: String, yType: String,
  height: { type: Number, default: 322 }, legend: { type: Boolean, default: true },
  expanded: Boolean, spectrum: Boolean,
});
const emit = defineEmits(['plot-range', 'plot-point', 'plot-hover']);
const el = ref(null);
let observer, frame, drawing, rendered, disposed, rerender;

const light = { surface: '#fff', grid: '#e8eef6', text: '#536582', border: '#dbe4f1' };
const dark = { surface: '#101b2b', grid: '#2b3b52', text: '#aebdd4', border: '#3b4d68' };
const markerColor = {
  shaft: { line: '#8197b8', text: '#556f93', darkText: '#afc3df' },
  bearing: { line: '#c68636', text: '#905911', darkText: '#e1aa63' },
  example: { line: '#8b60ba', text: '#713ba4', darkText: '#c9a6f2' },
};
const escape = value => String(value).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function changedRange(event) {
  if (drawing) return;
  for (const axis of ['x', 'y']) {
    const prefix = axis + 'axis';
    const supplied = event[prefix + '.range'];
    const range = Array.isArray(supplied) ? supplied : [event[prefix + '.range[0]'], event[prefix + '.range[1]']];
    if (range.length === 2 && range.every(Number.isFinite)) emit('plot-range', { axis, value: range });
    else if (event[prefix + '.autorange']) emit('plot-range', { axis, value: null });
  }
}

function eventPoint(event) {
  const point = event.points?.find(row => row.data?.channelId && Number.isFinite(row.x) && Number.isFinite(row.y));
  return point ? { x: point.x, y: point.y, channelId: point.data.channelId } : null;
}

function changedPoint(event) {
  const point = eventPoint(event);
  if (point) emit('plot-point', point);
}

function schedule() {
  rerender = true;
  if (disposed || frame != null || drawing) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    void draw().catch(error => console.error('Spectrum rendering failed', error));
  });
}

async function draw() {
  const node = el.value;
  if (!node?.clientWidth || disposed) return;
  drawing = true;
  rerender = false;
  try {
    const width = node.clientWidth;
    const isDark = prefs.theme === 'dark';
    const palette = isDark ? dark : light;
    const compact = width < 480;
    const margin = { l: compact ? 44 : 56, r: compact ? 11 : 20, t: props.markers.length ? 59 : 18, b: props.legend ? 63 : 43 };
    const axis = (title, range) => ({ title: { text: title, standoff: 8 }, gridcolor: palette.grid,
      linecolor: palette.border, zerolinecolor: palette.grid, ...(range?.length === 2 ? { range, autorange: false } : { autorange: true }) });
    const yRange = props.yType === 'log' ? props.axisRange.y?.filter(value => value > 0).map(Math.log10) : props.axisRange.y;
    const [low, high] = props.axisRange.x ?? props.domain;
    const annotations = labelPositions(props.markers.filter(row => !row.muted), low, high, Math.max(1, width - margin.l - margin.r))
      .map(({ marker, lane }) => ({ x: marker.hz, y: 1, yref: 'paper', yshift: 9 + lane * 15, showarrow: false,
        text: marker.name, font: { size: 11, color: markerColor[marker.kind][isDark ? 'darkText' : 'text'] } }));
    const shapes = props.markers.map(marker => ({ type: 'line', x0: marker.hz, x1: marker.hz, y0: 0, y1: 1, yref: 'paper',
      opacity: marker.muted ? .22 : 1, line: { color: markerColor[marker.kind].line, dash: marker.kind === 'shaft' ? 'dash' : 'dot', width: 1 } }));
    const traces = [...props.traces];
    if (props.markers.length) traces.push({
      type: 'scatter', mode: 'markers', x: props.markers.map(row => row.hz), y: props.markers.map(() => .99), yaxis: 'y2',
      text: props.markers.map(row => [row.name, row.alias, Number(row.hz.toFixed(4)) + ' Hz', row.rpm && row.rpm + ' RPM',
        row.toleranceHz != null && '±' + Number(row.toleranceHz.toFixed(5)) + ' Hz', row.source]
        .filter(Boolean).map(escape).join('<br>')), marker: { size: 12, color: 'rgba(0,0,0,0)' },
      hovertemplate: '%{text}<extra></extra>', showlegend: false,
    });
    await Plotly.react(node, traces, {
      width, height: props.spectrum ? node.clientHeight : props.height, autosize: false, margin,
      paper_bgcolor: props.spectrum ? palette.surface : 'transparent', plot_bgcolor: props.spectrum ? palette.surface : 'transparent',
      font: { family: 'Inter, system-ui, sans-serif', color: palette.text, size: 11 }, showlegend: props.legend,
      legend: { orientation: 'h', x: 0, y: -0.24, font: { size: 10 } },
      xaxis: { ...axis(props.xTitle, props.axisRange.x), type: props.axisType, uirevision: JSON.stringify(props.axisRange.x) },
      yaxis: { ...axis(props.yTitle, yRange), type: props.yType, uirevision: JSON.stringify([props.yType, yRange]),
        showspikes: props.spectrum, spikemode: 'toaxis', spikesnap: 'data', spikedash: 'dot', spikethickness: 1,
        rangemode: props.spectrum && props.yType !== 'log' && props.xTitle?.includes('Hz') ? 'tozero' : undefined },
      yaxis2: { overlaying: 'y', visible: false, fixedrange: true, range: [0, 1] },
      uirevision: props.viewKey, shapes: [...props.shapes, ...shapes], annotations, hovermode: 'closest',
    }, { responsive: false, displaylogo: false, displayModeBar: !props.spectrum,
      modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d', 'toImage'], showTips: false });
    if (!disposed && !rendered) {
      node.on('plotly_relayout', changedRange);
      node.on('plotly_click', changedPoint);
      if (props.spectrum) {
        node.on('plotly_hover', event => emit('plot-hover', eventPoint(event)));
        node.on('plotly_unhover', () => emit('plot-hover', null));
      }
      rendered = true;
    }
  } finally {
    drawing = false;
    if (disposed) Plotly.purge(node);
    else if (rerender) schedule();
  }
}

watch(() => [props.traces, props.shapes, props.markers, props.domain, props.axisRange, props.viewKey, props.xTitle,
  props.yTitle, props.yType, props.expanded, prefs.theme], schedule, { flush: 'post' });
onMounted(() => {
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(schedule);
    observer.observe(el.value);
  } else window.addEventListener('resize', schedule);
  schedule();
});
onBeforeUnmount(() => {
  disposed = true;
  if (props.spectrum) emit('plot-hover', null);
  observer?.disconnect();
  window.removeEventListener('resize', schedule);
  if (frame != null) cancelAnimationFrame(frame);
  if (!drawing && rendered && el.value) Plotly.purge(el.value);
});
</script>

<template>
  <div ref="el" class="plot-box" :class="{ 'v47-plot': spectrum }" role="img" :aria-label="xTitle + ' / ' + yTitle"></div>
</template>
