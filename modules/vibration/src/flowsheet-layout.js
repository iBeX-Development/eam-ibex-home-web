export const flowLinkKinds = ['main', 'branch', 'dataset', 'ai', 'feedback'];

const workflowLinks = [
  { from: 'input', to: 'quality', kind: 'main' },
  { from: 'quality', to: 'measurements', kind: 'main' },
  { from: 'measurements', to: 'analysis', kind: 'main' },
  { from: 'analysis', to: 'review', kind: 'main' },
  { from: 'review', to: 'report', kind: 'main' },
  { from: 'review', to: 'ai', kind: 'ai', route: 'ai-input', label: ['Баталсан нотолгоо', 'Approved evidence'] },
  { from: 'ai', to: 'report', kind: 'ai', route: 'ai-output', label: ['Дүгнэлтэд нэмэх', 'Add to conclusion'] },
  { from: 'equipment', to: 'input', kind: 'branch' },
  { from: 'datasets', to: 'input', kind: 'dataset', route: 'dataset', label: ['Файл сонгосон үед', 'When a file is selected'] },
  { from: 'catalogue', to: 'analysis', kind: 'branch' },
  { from: 'standards', to: 'report', kind: 'branch' },
  { from: 'measurements', to: 'admin', kind: 'branch', route: 'lower', offset: -.25 },
  { from: 'measurements', to: 'overview', kind: 'branch' },
  { from: 'analysis', to: 'overview', kind: 'branch', route: 'lower', offset: -.23, destination: .24 },
  { from: 'analysis', to: 'monitoring', kind: 'branch' },
  { from: 'analysis', to: 'excel', kind: 'branch', route: 'lower', offset: .24 },
  { from: 'quality', to: 'input', kind: 'feedback', route: 'correction', label: ['Засвар шаардлагатай', 'Needs correction'] },
  { from: 'review', to: 'input', kind: 'feedback', route: 'remeasure', label: ['Давтан хэмжилт', 'Repeat measurement'] },
];

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const below = (box, offset = 0) => [box.x + box.width * offset, box.bottom];
const above = (box, offset = 0) => [box.x + box.width * offset, box.top - 3];

function viaRow(start, end, y) {
  return [start, [start[0], y], [end[0], y], end];
}

function horizontalRoute(link, from, to, height) {
  if (link.kind === 'main') {
    return { points: [[from.right, from.y], [to.left - 3, to.y]] };
  }

  switch (link.route) {
    case 'ai-input': {
      const start = [from.x, from.top], end = [to.x, to.bottom + 3];
      return { points: [start, end], caption: [from.x - 10, (start[1] + end[1]) / 2 + 4], captionAnchor: 'end' };
    }
    case 'ai-output': {
      const start = below(from, .27), end = above(to, -.31);
      const y = (start[1] + end[1]) / 2;
      return { points: viaRow(start, end, y), caption: [(start[0] + end[0]) / 2, y - 8] };
    }
    case 'dataset': {
      const start = below(from);
      const end = above(to, .24);
      const y = (start[1] + end[1]) / 2;
      return { points: viaRow(start, end, y), caption: [(start[0] + end[0]) / 2, y - 8] };
    }
    case 'lower': {
      const start = below(from, link.offset);
      const end = above(to, link.destination);
      const y = start[1] + (end[1] - start[1]) * .6;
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

function verticalRoute(link, from, to, hasAi) {
  if (link.kind === 'ai') {
    const start = below(from), end = above(to);
    return { points: [start, end], caption: [start[0] + 10, (start[1] + end[1]) / 2 + 4], captionAnchor: 'start' };
  }
  if (hasAi && link.from === 'review' && link.to === 'report') {
    const lane = from.right + 14;
    return { points: [[from.right, from.y], [lane, from.y], [lane, to.y], [to.right + 3, to.y]] };
  }
  if (link.kind === 'main') {
    return { points: [below(from), above(to)] };
  }
  const repeat = link.route === 'remeasure';
  const lane = repeat ? 10 : 22;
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

export function drawFlowsheet(positions, height, vertical) {
  const links = [];
  for (const link of workflowLinks) {
    const from = positions[link.from];
    const to = positions[link.to];
    if (!from || !to || (vertical && !['main', 'ai', 'feedback'].includes(link.kind))) continue;
    const { points, caption, captionAnchor } = vertical
      ? verticalRoute(link, from, to, !!positions.ai) : horizontalRoute(link, from, to, height);
    const length = points.slice(1).reduce((total, point, i) => total + distance(points[i], point), 0);
    links.push({ ...link, caption, captionAnchor, path: svgPath(points), travel: Math.max(.62, length / 126) });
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
