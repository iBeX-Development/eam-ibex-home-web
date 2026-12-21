// Distances are in pixels of the 480 × 432 heartbeat sequence.
const TAU = 2 * Math.PI;
const COUNT = 144;
const RIM = 149;
const clamp = x => Math.max(0, Math.min(1, x));
const pulse = x => Math.exp(-0.5 * x * x);

// Each 36-frame beat swells on a different axis. Angles were measured
// clockwise from 12 o'clock in the original clip, at its eight main peaks.
const axes = [-0.94, 0.11, -0.29, 0.12, 1.54, 0.57, 0.94, 0.56];
export function heartbeat(time) {
  const frame = time * 30;
  const beat = Math.floor(frame / 36);
  const phase = frame - beat * 36;
  const strike = pulse((phase - 4.85) / 1.63);
  const echo = pulse((phase - 10.9) / 2.02);
  return {
    axis: axes[beat % axes.length],
    swell: strike + 0.5 * echo,
    energy: pulse((phase - 5.6) / 2.0) + 0.62 * pulse((phase - 11.7) / 2.35)
  };
}

// The beat follows the video. The finer ripples run on an unwrapped clock
// so that individual rays don't all reset when the 9.6-second clip loops.
export function updateBands(bands, time, clock, compact = false) {
  const { axis, swell, energy } = heartbeat(time);
  for (let i = 0; i < COUNT; i++) {
    const angle = TAU * i / COUNT;
    const direction = Math.cos(2 * (angle - axis));
    const ripple = 0.5 + 0.22 * Math.sin(5 * angle - clock * 4.1)
      + 0.17 * Math.sin(11 * angle + clock * 6.7)
      + 0.11 * Math.sin(19 * angle - clock * 9.1);
    const peak = energy * (0.72 + 0.28 * direction);
    const level = clamp(0.06 + 0.66 * ripple * ripple + peak * (0.52 + 0.44 * ripple));
    const band = bands[i];
    // Leave the side labels clear on narrow layouts, without changing
    // the position or size of the sphere, ring or module buttons.
    band.room = compact ? 1 - 0.56 * clamp((Math.abs(Math.sin(angle)) - 0.53) * 2.6) : 1;
    band.root = RIM + swell * (7.7 + 5.4 * direction);
    band.level = level;
    band.peak = peak;
    band.stretch = 1 / (0.54 + 0.87 * level * band.room) - 1;
  }
  return bands;
}

export function createBands() {
  const bands = Array.from({ length: COUNT }, () => ({}));
  bands.push(bands[0]); // Wrap interpolation at the top of the sphere.
  return bands;
}

// Cache polar coordinates for just the outer fringe. Remap the light
// already present in the footage, leaving the detailed inner surface intact.
export function createFringe(width, height) {
  const limit = height / 2;
  const capacity = Math.ceil(Math.PI * ((limit + 1) ** 2 - (RIM - 1) ** 2) / 2);
  const indices = new Uint32Array(capacity);
  const radius = new Float32Array(capacity);
  const angle = new Float32Array(capacity);
  const dxUnit = new Float32Array(capacity);
  const dyUnit = new Float32Array(capacity);
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - width / 2;
      const dy = y + 0.5 - height / 2;
      // Only the lit hemisphere has long baked-in projections. The
      // unlit side gets live strands without resampling its faint texture.
      const r2 = dx * dx + dy * dy;
      if (dy > dx || r2 < RIM * RIM || r2 >= limit * limit) continue;
      const r = Math.sqrt(r2);
      const fade = clamp((dx - dy) / 38);
      indices[count] = y * width + x;
      radius[count] = r;
      angle[count] = (Math.atan2(dx, -dy) / TAU + 1) % 1 * COUNT;
      dxUnit[count] = dx / r * fade;
      dyUnit[count] = dy / r * fade;
      count++;
    }
  }
  const alpha = width * height * 4;

  return function shapeFringe(source, frame, bands) {
    for (let n = 0; n < count; n++) {
      const i = angle[n] | 0;
      const mix = angle[n] - i;
      const a = bands[i], b = bands[i + 1];
      const r = radius[n];
      const outside = r - (a.root + (b.root - a.root) * mix);
      if (outside <= 0) continue;
      const pixel = indices[n];
      const target = pixel * 4;
      const shift = outside * (a.stretch + (b.stretch - a.stretch) * mix);
      if (r + shift >= limit - 1) {
        frame[target + 3] = 0;
        continue;
      }
      const x = shift * dxUnit[n], y = shift * dyUnit[n];
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const p = target + 4 * (y0 * width + x0);
      const q = p + 4 * width;
      // Bilinear sampling keeps the thin filaments smooth as they retract.
      for (let ch = 0; ch < 4; ch++) {
        const c = ch === 3 ? alpha : ch;
        const upper = source[p + c] + fx * (source[p + 4 + c] - source[p + c]);
        const lower = source[q + c] + fx * (source[q + 4 + c] - source[q + c]);
        frame[target + ch] = upper + fy * (lower - upper);
      }
      frame[target + 3] *= clamp((limit - r) / 10);
    }
  };
}

// One soft strand and one glint per palette, reused at every angle.
function makeLights(day) {
  const strand = document.createElement('canvas');
  strand.width = 96;
  strand.height = 16;
  const pen = strand.getContext('2d');
  const beam = pen.createLinearGradient(0, 0, 96, 0);
  beam.addColorStop(0, 'transparent');
  beam.addColorStop(0.2, day ? '#8333dd99' : '#a65bff91');
  beam.addColorStop(0.76, day ? '#7426d4df' : '#e1b8fff0');
  beam.addColorStop(0.96, day ? '#a954ed' : '#fff4ff');
  beam.addColorStop(1, 'transparent');
  pen.fillStyle = beam;
  pen.shadowColor = day ? '#893cdc' : '#c287ff';
  pen.shadowBlur = 5;
  pen.fillRect(0, 6, 96, 4);
  const glint = document.createElement('canvas');
  glint.width = glint.height = 32;
  const glow = glint.getContext('2d');
  const spot = glow.createRadialGradient(16, 16, 0, 16, 16, 16);
  spot.addColorStop(0, '#ffffff');
  spot.addColorStop(0.16, day ? '#8731d7' : '#fff6ff');
  spot.addColorStop(0.32, day ? '#6c1db4ac' : '#deaaffcb');
  spot.addColorStop(0.63, day ? '#8d35dc45' : '#ad54ff52');
  spot.addColorStop(1, 'transparent');
  glow.fillStyle = spot;
  glow.fillRect(0, 0, 32, 32);
  return { strand, glint };
}

export function createRays(context) {
  const { width, height } = context.canvas;
  const narrow = matchMedia('(max-width: 680px)');
  const bands = createBands();
  const shapeFringe = createFringe(width, height);
  const dark = makeLights(false), light = makeLights(true);
  // Stable irregular spacing. No per-frame random positions or flashing noise.
  const rays = Array.from({ length: COUNT * 2 }, (_, i) => {
    const phase = TAU * ((i * 0.618034) % 1);
    const theta = TAU * (i + 0.33 * Math.sin(phase)) / (COUNT * 2);
    const x = Math.sin(theta), y = -Math.cos(theta);
    const facing = (1 + 0.58 * x - 0.81 * y) / 2;
    return {
      x, y, phase, band: bands[i >> 1],
      light: 0.42 + 0.58 * facing,
      length: 0.38 + 0.62 * ((i * 0.754878 + 0.12 * Math.sin(i * 1.8) + 1) % 1),
      speed: 3.4 + 4.7 * ((i * 0.414214) % 1),
      fine: i % 3 !== 0,
      launch: -1,
      start: 0
    };
  });

  return (source, frame, time, clock, day) => {
    updateBands(bands, time, clock, narrow.matches);
    shapeFringe(source, frame.data, bands);
    context.putImageData(frame, 0, 0);
    const { strand, glint } = day ? light : dark;
    context.save();
    context.globalCompositeOperation = day ? 'source-over' : 'lighter';
    for (const ray of rays) {
      const { x, y, phase, band, speed, fine } = ray;
      const flicker = 0.5 + 0.5 * Math.sin(phase + clock * speed);
      const amplitude = clamp(band.level * (0.74 + 0.38 * flicker) + 0.13 * flicker);
      const reach = (7 + 53 * amplitude) * ray.length * (0.7 + 0.3 * ray.light);
      const tip = Math.min(205, band.root + reach * band.room);
      const intensity = ray.light * band.room * (0.2 + 0.64 * amplitude + 0.16 * band.peak);
      const thickness = fine ? 4.2 : 7;
      context.setTransform(x, y, -y, x, width / 2, height / 2);
      context.globalAlpha = clamp(intensity * (fine ? 0.93 : 0.49));
      // Keep the soft foot in contact with the solid silhouette even
      // when the luminous layer bulges past it on a light background.
      const foot = RIM - 5;
      context.drawImage(strand, foot, -thickness / 2, tip - foot, thickness);
      const flash = flicker ** 5;
      if (flash > 0.12) {
        const size = 3 + 6 * flash + 2 * band.peak;
        context.globalAlpha = clamp(intensity * flash * 1.6);
        context.drawImage(glint, tip - size / 2, -size / 2, size, size);
      }
      // A few highlights detach from their tips, travel and dissolve.
      if (!fine) {
        const cycle = phase / TAU + clock * (0.31 + 0.04 * speed);
        const life = cycle % 1;
        if (life < 0.2) {
          // Capture the release point once. The light continues outward
          // even if its strand contracts during the same heartbeat.
          if (ray.launch !== Math.floor(cycle)) {
            ray.launch = Math.floor(cycle);
            ray.start = tip;
          }
          const u = life / 0.2;
          const front = ray.start + u * (211 - ray.start) * band.room;
          const size = 7 - u * 4;
          context.globalAlpha = clamp(Math.sin(Math.PI * u) * (0.38 * band.room + intensity));
          context.drawImage(strand, front - 9, -2, 9, 4);
          context.drawImage(glint, front - size / 2, -size / 2, size, size);
        }
      }
    }
    context.restore();
  };
}
