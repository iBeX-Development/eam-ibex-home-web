export const flowLinkKinds = ['main', 'branch', 'dataset', 'ai', 'feedback'];

export const workflowLinks = [
  { from: 'input', to: 'quality', kind: 'main' },
  { from: 'quality', to: 'measurements', kind: 'main' },
  { from: 'measurements', to: 'analysis', kind: 'main' },
  { from: 'analysis', to: 'review', kind: 'main' },
  { from: 'review', to: 'report', kind: 'main' },
  { from: 'review', to: 'ai', kind: 'ai', route: 'ai-input', label: ['Баталсан нотолгоо', 'Approved evidence'] },
  { from: 'ai', to: 'report', kind: 'ai', route: 'ai-output', label: ['Дүгнэлтэд нэмэх', 'Add to conclusion'] },
  { from: 'equipment', to: 'iot', kind: 'branch', route: 'sensor' },
  { from: 'datasets', to: 'input', kind: 'dataset', route: 'dataset', label: ['Эх файл оруулах', 'File import'] },
  { from: 'measurements', to: 'datasets', kind: 'dataset', route: 'training', label: ['XYZ · Сургалт', 'XYZ · Training'] },
  { from: 'iot', to: 'input', kind: 'branch', route: 'intake', destination: -.16 },
  { from: 'catalogue', to: 'analysis', kind: 'branch' },
  { from: 'standards', to: 'report', kind: 'branch' },
  { from: 'standards', to: 'analysis', kind:'branch', route:'standardBand', note:['PSD зурвасын RMS шалгуур','PSD band RMS criteria'] },
  { from: 'measurements', to: 'admin', kind: 'branch', route: 'lower', offset: -.25, note:['Браузерын сангийн нөөц','Browser workspace backup'] },
  { from: 'measurements', to: 'overview', kind: 'branch' },
  { from: 'analysis', to: 'overview', kind: 'branch', route: 'lower', offset: -.23, destination: .23, lane: .36 },
  { from: 'measurements', to: 'monitoring', kind: 'branch', route: 'lower', offset: .4, destination: -.27, lane: .78 },
  { from: 'analysis', to: 'monitoring', kind: 'branch' },
  { from: 'analysis', to: 'excel', kind: 'branch', route: 'lower', offset: .24 },
  { from:'iot', to:'monitoring', kind:'branch', route:'telemetry', label:['IoT тренд','IoT trends'] },
  { from:'datasets', to:'ai', kind:'dataset', route:'approved', label:['Баталсан загвар','Approved model'] },
  { from:'datasets', to:'monitoring', kind:'dataset', route:'scoring', label:['Загварын үнэлгээ','Model scoring'] },
  { from:'review', to:'analysis', kind:'feedback', route:'amend', label:['Засвар','Amend'] },
  { from:'review', to:'overview', kind:'branch', route:'lower', offset:-.34, destination:.37, lane:.19, label:['Хяналтын төлөв','Review status'] },
  { from:'measurements', to:'excel', kind:'branch', route:'lower', offset:.27, destination:-.3, lane:.94, label:['Хөрвүүлэлт','Conversion'] },
  { from:'report', to:'excel', kind:'branch', route:'lower', offset:-.12, destination:.29, lane:.46, label:['Тайлангийн XLSX','Report workbook'] },
  { from:'equipment', to:'input', kind:'branch', route:'point', label:['Файлын цэг','File point'] },
  { from: 'quality', to: 'input', kind: 'feedback', route: 'correction', label: ['Засвар шаардлагатай', 'Needs correction'] },
  { from: 'review', to: 'input', kind: 'feedback', route: 'remeasure', label: ['Давтан хэмжилт', 'Repeat measurement'] },
];

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const below = (box, offset = 0) => [box.x + box.width * offset, box.bottom];
const above = (box, offset = 0) => [box.x + box.width * offset, box.top - 3];

function viaRow(start, end, y) {
  return [start, [start[0], y], [end[0], y], end];
}

// In the IoT view the upper row runs to the right, then returns along
// the lower row. The independent trend connection needs no crossings.
export const trainingPositions = {
  equipment:[1,1], iot:[1,2], input:[1,3], quality:[1,4],
  measurements:[2,4], datasets:[2,3], ai:[2,1], monitoring:[2,2],
};
function trainingRoute(link, from, to) {
  const center=(from.x+to.x)/2;
  if (link.route==='approved') {
    const start=below(from), end=[to.x,to.bottom+3], lane=Math.max(from.bottom,to.bottom)+36;
    return {points:viaRow(start,end,lane), caption:[center,lane-7]};
  }
  if (link.route==='correction') {
    const start=[from.x,from.top],end=above(to),lane=Math.min(from.top,to.top)-24;
    return {points:viaRow(start,end,lane),caption:[center,lane-6]};
  }
  if (link.route==='telemetry' || link.from==='quality') {
    const quality=link.from==='quality';
    return {points:[below(from),above(to)],caption:[from.x+(quality?-10:10),(from.bottom+to.top)/2+4],captionAnchor:quality?'end':'start'};
  }
  const right=from.x<to.x;
  const points=right?[[from.right,from.y],[to.left-3,to.y]]:[[from.left,from.y],[to.right+3,to.y]];
  return {points};
}

function horizontalRoute(link, from, to, height, positions) {
  if (link.kind === 'main' || link.route === 'sensor') {
    return { points: [[from.right, from.y], [to.left - 3, to.y]] };
  }

  switch (link.route) {
    case 'standardBand': {
      const start=below(from,-.42),end=above(to,.27);
      return {points:viaRow(start,end,end[1]-Math.max(7,(end[1]-start[1])*.15))};
    }
    case 'point':
      return {points:[below(from,-.36),above(to,-.36)]};
    case 'approved': {
      const start = [from.x,from.top], end = [to.x,to.top-3];
      const lane = Math.min(from.top,to.top,positions.catalogue?.top ?? Infinity)-18;
      return {points:viaRow(start,end,lane),caption:[(from.x+to.x)/2,lane-6]};
    }
    case 'amend': {
      const y=Math.min(from.y,to.y)+21;
      return {points:[[from.left,y],[to.right+3,y]]};
    }
    case 'telemetry':
    case 'scoring': {
      // Only turn in the gutters. This keeps long sensor/model paths clear of the main row.
      const metric=link.route==='telemetry';
      const next=positions[metric?'datasets':'catalogue'];
      const start=below(from,metric ? .31 : .4), end=above(to,metric?-.41:-.12);
      const lane=next?(from.right+next.left)/2:from.right+12;
      const limit=positions[metric?'quality':'measurements']?.top ?? from.bottom+40;
      const a=from.bottom+Math.max(7,(limit-from.bottom)*.28);
      const gap=to.top-(positions.analysis?.bottom ?? (to.top-58));
      const b=to.top-Math.max(9,gap*(metric ? .14 : .48));
      return {points:[start,[start[0],a],[lane,a],[lane,b],[end[0],b],end]};
    }
    case 'ai-input': {
      const start = [from.x, from.top], end = [to.x, to.bottom + 3];
      return { points: [start, end], caption: [from.x - 10, (start[1] + end[1]) / 2 + 4], captionAnchor: 'end' };
    }
    case 'ai-output': {
      const start = below(from, .27), end = above(to, -.31);
      const y = (start[1] + end[1]) / 2;
      return { points: viaRow(start, end, y), caption: [(start[0] + end[0]) / 2, y - 8] };
    }
    case 'training': {
      const start = [from.x + from.width * .1, from.top], end = [to.x + to.width * .1, to.bottom + 3];
      return { points: [start, end], caption: [start[0] + 9, (start[1] + end[1]) / 2 + 4], captionAnchor: 'start' };
    }
    case 'dataset': {
      const start = below(from,-.16);
      const end = above(to, .24);
      const y = start[1] + (end[1] - start[1]) * .75;
      return { points: viaRow(start, end, y), caption: [(start[0] + end[0]) / 2 + from.width * .1, y - 8] };
    }
    case 'intake':
    case 'lower': {
      const start = below(from, link.offset);
      const end = above(to, link.destination);
      const y = start[1] + (end[1] - start[1]) * (link.lane ?? (link.route === 'intake' ? .30 : .57));
      return { points: viaRow(start, end, y) };
    }
    case 'correction': {
      const start = below(from, -.23);
      const end = [to.x - to.width * .19, to.bottom + 3];
      const y = Math.max(start[1], end[1]) + 23;
      return { points: viaRow(start, end, y), caption: [(start[0] + end[0]) / 2, y - 8] };
    }
    case 'remeasure': {
      const start = below(from, .26);
      const right = from.right + 15;
      const left = to.left * .42;
      const y = height - 19;
      const entrance = to.y + 14;
      return {
        points: [start, [start[0], start[1] + 16], [right, start[1] + 16],
          [right, y], [left, y], [left, entrance], [to.left - 3, entrance]],
        caption: [(right + left) / 3, y - 8],
      };
    }
    default:
      return { points: [below(from), above(to)] };
  }
}

function verticalRoute(link, from, to, hasAi, training) {
  if (training && link.route==='training') return {points:[below(from),above(to)]};
  if (link.route==='training') {
    const x=from.right+24;
    return {points:[[from.right,from.y-8],[x,from.y-8],[x,to.y],[to.right+3,to.y]]};
  }
  if (['telemetry','scoring','approved'].includes(link.route)) {
    const x = link.route==='telemetry' ? 8 : link.route==='scoring' ? 18 : 28;
    const a = from.y+(link.route==='approved'?-12:16), b=to.y+(link.route==='telemetry'?12:-12);
    return {points:[[from.left,a],[x,a],[x,b],[to.left-3,b]]};
  }
  if(link.route==='amend') {
    const x=from.right+12;
    return {points:[[from.right,from.y-16],[x,from.y-16],[x,to.y],[to.right+3,to.y]]};
  }
  if (link.kind === 'ai') {
    const start = below(from), end = above(to);
    return { points: [start, end], caption: [start[0] + 10, (start[1] + end[1]) / 2 + 4], captionAnchor: 'start' };
  }
  if (hasAi && link.from === 'review' && link.to === 'report') {
    const lane = from.right + 14;
    return { points: [[from.right, from.y], [lane, from.y], [lane, to.y], [to.right + 3, to.y]] };
  }
  if (link.kind === 'main' || ['sensor','intake'].includes(link.route)) {
    return { points: [below(from), above(to)] };
  }
  const repeat = link.route === 'remeasure';
  const lane = repeat ? 11 : 34;
  const entrance = to.y + (repeat ? 13 : -7);
  return { points: [[from.left, from.y], [lane, from.y], [lane, entrance], [to.left - 3, entrance]] };
}

function svgPath(points) {
  let path = `M ${points[0].join(' ')}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const before = points[i - 1];
    const current = points[i];
    const after = points[i + 1];
    const beforeLength = distance(before, current);
    const afterLength = distance(current, after);
    const radius = Math.min(8, beforeLength / 2, afterLength / 2);
    if (!radius) continue;
    const entry = current.map((value, axis) => value + (before[axis] - value) * radius / beforeLength);
    const exit = current.map((value, axis) => value + (after[axis] - value) * radius / afterLength);
    path += ` L ${entry.join(' ')} Q ${current.join(' ')} ${exit.join(' ')}`;
  }
  return `${path} L ${points.at(-1).join(' ')}`;
}

function runTiming(travel, period, delay) {
  const progress = travel / period;
  const cut = progress.toFixed(4);
  return {
    duration: `${period.toFixed(2)}s`,
    pathTimes: `0;${cut};1`,
    opacityTimes: `0;${(progress * .17).toFixed(4)};${(progress * .84).toFixed(4)};${cut};1`,
    starts: [0, .16, .32].map(offset => `${(delay + offset - period).toFixed(2)}s`),
  };
}

// Auxiliary relationships use a labelled directory instead of overlaying unrelated
// long wires. The same definitions feed compact links and the selected-node inspector.
const contextual = link => ['point','amend'].includes(link.route) || (link.route==='lower' && !!link.label);
export function inPathway(link,focus) {
  if(focus==='training')return ['sensor','intake','training','approved','scoring','telemetry','correction'].includes(link.route)
    || ['input','quality'].includes(link.from);
  if(focus==='review')return link.kind==='main'||link.kind==='ai'||link.kind==='feedback'||
    link.from==='standards'||link.to==='overview'||link.to==='excel'||link.route==='point';
  return focus!=='all' || !contextual(link);
}
export function drawFlowsheet(positions, height, vertical, focus='all') {
  const links = [];
  for (const link of workflowLinks) {
    const from = positions[link.from];
    const to = positions[link.to];
    if (!from || !to) continue;
    const training=focus==='training';
    if (!inPathway(link,focus)) continue;
    if (vertical && !['main','ai','feedback'].includes(link.kind) &&
      !['sensor','intake','training'].includes(link.route) && !(training && ['telemetry','scoring','approved'].includes(link.route))) continue;
    const { points, caption, captionAnchor } = vertical
      ? verticalRoute(link, from, to, !!positions.ai, training)
      : training ? trainingRoute(link,from,to) : horizontalRoute(link, from, to, height, positions);
    const length = points.slice(1).reduce((total, point, i) => total + distance(points[i], point), 0);
    const label = training && link.from==='quality' && link.to==='measurements' ? ['Шалгаж хадгалах','Validated recording']
      : !training && link.route==='training' ? ['Сургалт','Training'] : link.label;
    links.push({ ...link, label, caption, captionAnchor, path: svgPath(points), travel: Math.max(.62, length / 126) });
  }

  const sequences = new Map(['main', 'ai'].map(kind => [kind, {
    period: links.filter(link => link.kind === kind).reduce((total, link) => total + link.travel + .16, .7),
    nextStart: 0,
  }]));
  for (const [index, link] of links.entries()) {
    const sequence = sequences.get(link.kind);
    if (sequence) {
      link.motion = runTiming(link.travel, sequence.period, sequence.nextStart);
      sequence.nextStart += link.travel + .16;
    } else {
      const period = Math.max(2.8, link.travel + .86);
      link.motion = runTiming(link.travel, period, (index * .43) % period);
    }
  }
  return links;
}
