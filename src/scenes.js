/* Minimal dual-pass ASCII character-field engine: Aurora, Black Hole, Radar. */
const drawAgyScene = (() => {
  'use strict';

  const SPECIAL = "v^~o|/\\@',zZ";
  const GLYPHS = {
    ascii: ' .:-=+*tx%S#' + SPECIAL,
    braille: ' ⠁⠃⠇⠏⠟⠿⡿⣿▊▉█' + SPECIAL,
    blocks: ' ·∙░▒▓█▀▄▌▐█' + SPECIAL,
    katakana: ' ｡･ｰ+=*ﾅﾓﾐｼ#' + SPECIAL
  };
  const CH = GLYPHS.ascii;
  const SCALES = { fine: 11, normal: 14, chunky: 18 };

  const hash = (x, y) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  const noise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  const tri = (x) => 1 - Math.abs(2 * (x - Math.floor(x)) - 1);
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => {
    const t = sat((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const wrap = (v, m) => ((v % m) + m) % m;

  const grad = (g, w, h, stops) => {
    const s = g.createLinearGradient(0, 0, 0, h);
    stops.forEach(([p, c]) => s.addColorStop(p, c));
    g.fillStyle = s;
    g.fillRect(0, 0, w, h);
  };

  const glow = (g, x, y, r, color) => {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, color);
    s.addColorStop(1, color.slice(0, 7) + '00');
    g.fillStyle = s;
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  };

  const stars = (o, i, j, t, c, y, top = 0.6) => {
    const h = hash(i, j);
    if (y < top && h > 0.987) {
      o.v = (h > 0.997 ? 0.9 : 0.35) * (0.6 + 0.4 * Math.sin(t * 1.7 + h * 80));
      o.c = c;
      o.g = h > 0.997 ? 6 : 1;
      return true;
    }
    return false;
  };

  const AUR = [
    [-0.05, 0.62, 0.4, 1],
    [0.42, 0.66, 0.32, 0.95],
    [0.2, 0.6, 0.22, 0.7]
  ];

  const bhDisk = (dx, dy, rd, t, o, back) => {
    if (rd < 0.09 || rd > 0.34) return false;
    const a = Math.atan2(dy * 3.4, dx);
    const I =
      (noise(a * 3 - (t * 0.5) / rd, rd * 24) * 0.6 + 0.4) *
      (1 - (rd - 0.09) / 0.25) *
      (1.1 - (0.5 * dx) / rd);
    if (I < 0.12) return false;
    o.v = Math.min(1, I * (back ? 0.7 : 1.2));
    o.c = I > 0.75 ? 0 : I > 0.5 ? 1 : I > 0.3 ? 2 : 3;
    if (I > 0.85 && !back) o.t = 1;
    return true;
  };

  const radarWave = (x, q) => 0.5 + 0.13 * Math.sin(x * 16 - q * 3) * Math.sin(x * 2.4 + q * 0.7);

  const PX = new Float64Array(16);
  const PY = new Float64Array(16);
  const PZ = new Float64Array(16);

  const SCENES = {
    aurora: {
      pal: ['#c9ffe4', '#62f0aa', '#2fc0a8', '#a27cff', '#ff86cc', '#1c3450', '#0d1a29', '#d3e3f3', '#e8f0ff', '#2a6f72'],
      ink: '#0a1622',
      bg(g, w, h) {
        grad(g, w, h, [[0, '#030915'], [0.55, '#0a1d2e'], [0.8, '#10354a'], [1, '#081828']]);
        glow(g, w * 0.5, h * 0.45, h * 0.9, '#22c49a24');
      },
      f(x, y, t, A, o, i, j) {
        const far = 0.66 - 0.15 * tri(x * 1.3 + 0.2) - 0.06 * tri(x * 3.1 + 0.6) - 0.02 * noise(x * 9, 1);
        const near = 0.79 - 0.07 * tri(x * 2.2 + 0.5) - 0.03 * noise(x * 12, 2);
        const lake = 0.87;
        let yy = y;
        let refl = 1;
        if (y > lake) {
          yy = 2 * lake - y + 0.01 * Math.sin(y * 160 + t * 2);
          refl = 0.38;
        } else if (y > near) {
          o.t = 1;
          o.c = 6;
          return;
        } else if (y > far) {
          o.t = 1;
          o.c = y < far + 0.03 && noise(x * 36, y * 36) > 0.35 ? 7 : 5;
          return;
        }
        let v = 0;
        let c = 1;
        for (let L = 0; L < 3; L++) {
          const C = AUR[L];
          const s = (x - A * C[0]) / (A * C[1]);
          if (s < 0 || s > 1) continue;
          const env = sm(0, 0.18, s) * sm(0, 0.18, 1 - s);
          const hem = C[2] + 0.07 * Math.sin(s * 5.2 + t * 0.09 + L * 2) + 0.035 * Math.sin(s * 13 - t * 0.15 + L);
          const d = hem - yy;
          if (d < -0.02) continue;
          const rise = d < 0 ? 1 + d * 50 : Math.exp(-d * (2.6 + L * 0.8));
          const ray = 0.45 + 0.55 * noise(s * 60 + L * 9, t * 0.18 + L);
          const pulse = 0.7 + 0.3 * Math.sin(s * 7 - t * 0.35 + L * 1.7);
          const I = env * rise * ray * pulse * C[3] * (1 + 0.35 * (o.e || 0));
          if (I > v) {
            v = I;
            c = d < 0.025 ? 0 : d < 0.08 ? 1 : d < 0.17 ? 2 : L === 1 ? 4 : 3;
          }
        }
        v *= refl;
        if (v > 0.08) {
          o.v = Math.min(1, v);
          o.c = c;
          if (v > 0.78 && refl === 1 && c === 0) o.t = 1;
          else if (refl < 1) o.g = v > 0.25 ? 14 : -1;
          return;
        }
        if (y > lake) {
          if (noise(x * 14, y * 60 + t * 0.4) > 0.74) {
            o.v = 0.25;
            o.c = 9;
            o.g = 14;
          }
          return;
        }
        const h = hash(i, j);
        if (h > 0.985) {
          o.v = (h > 0.997 ? 0.9 : 0.35) * (0.6 + 0.4 * Math.sin(t * 2 + h * 90));
          o.c = 8;
          o.g = h > 0.997 ? 6 : 1;
        }
      }
    },

    blackhole: {
      pal: ['#fff8e8', '#ffc46a', '#ff7a3a', '#b03a6a', '#000000', '#cfd8ff', '#9a7cff'],
      ink: '#000000',
      bg(g, w, h) {
        grad(g, w, h, [[0, '#04020a'], [1, '#0a0614']]);
        glow(g, w - h * 0.5, h * 0.48, h * 0.8, '#ffb04a22');
      },
      f(x, y, t, A, o, i, j) {
        const dx = (x - (A - 0.5)) / 2.2;
        const dy = (y - 0.48) / 2.2;
        const d = Math.hypot(dx, dy);
        const rd = Math.hypot(dx, dy * 3.4);
        if (dy > 0 && bhDisk(dx, dy, rd, t, o, false)) return;
        if (d < 0.075) {
          o.t = 1;
          o.c = 4;
          return;
        }
        if (d < 0.09) {
          o.v = 0.9;
          o.c = 6;
          return;
        }
        if (dy <= 0 && bhDisk(dx, dy, rd, t, o, true)) return;
        if (dy < 0.02 && d > 0.09 && d < 0.14) {
          const I = (1 - (d - 0.09) / 0.05) * (0.6 + 0.4 * noise(Math.atan2(dy, dx) * 5 + t * 0.4, 3));
          if (I > 0.2) {
            o.v = I * 0.8;
            o.c = I > 0.5 ? 1 : 2;
            return;
          }
        }
        if (d > 0.2) stars(o, i, j, t, 5, y, 1.1);
      }
    },

    radar: {
      pal: ['#fff2c4', '#ffc24a', '#c8861c', '#6a4612', '#2e1e08', '#ff7a3a'],
      ink: '#0a0602',
      bg(g, w, h) {
        grad(g, w, h, [[0, '#0c0702'], [1, '#160c03']]);
        glow(g, w - h * 0.42, h * 0.5, h * 0.45, '#ffb04a14');
      },
      pre(t, A) {
        for (let k = 0; k < 7; k++) {
          const a = hash(k, 1) * 6.283 + t * 0.02 * (hash(k, 2) - 0.5);
          const r = 0.08 + 0.3 * hash(k, 3);
          PX[k] = A - 0.42 + r * Math.cos(a);
          PY[k] = 0.5 + r * Math.sin(a);
          PZ[k] = a;
        }
      },
      f(x, y, t, A, o, i, j) {
        const scan = j % 2 ? 0.75 : 1;
        const cx = A - 0.42;
        const dx = x - cx;
        const dy = y - 0.5;
        const r = Math.hypot(dx, dy);
        const sw = wrap(t * 1.1, 6.283);
        if (r < 0.4) {
          const lag = wrap(sw - wrap(Math.atan2(dy, dx), 6.283), 6.283);
          for (let k = 0; k < 7; k++) {
            if (Math.abs(x - PX[k]) < o.cw * 0.6 && Math.abs(y - PY[k]) < o.ch * 0.5) {
              const age = wrap(sw - wrap(PZ[k], 6.283), 6.283);
              o.v = Math.max(0.15, 1 - age / 3.5);
              o.c = age < 0.4 ? 0 : 1;
              o.t = age < 0.25 ? 1 : 0;
              o.g = 19;
              return;
            }
          }
          if (lag < 0.03) {
            o.t = 1;
            o.c = 0;
            return;
          }
          if (lag < 1.3) {
            const v = (1 - lag / 1.3) ** 2;
            if (v > 0.05) {
              o.v = v * 0.8 * scan;
              o.c = v > 0.5 ? 1 : 2;
              return;
            }
          }
          if (
            Math.abs(r - Math.round(r / 0.1) * 0.1) < 0.004 ||
            Math.abs(dx) < o.cw * 0.3 ||
            Math.abs(dy) < o.ch * 0.3
          ) {
            o.v = 0.4 * scan;
            o.c = 3;
            o.g = 1;
          }
          return;
        }
        if (Math.abs(r - 0.41) < 0.006) {
          o.v = 0.7;
          o.c = 2;
          return;
        }
        const L = 0.04;
        const R = A * 0.32;
        const inX = x > L && x < R;
        const inY = y > 0.25 && y < 0.75;
        if (inX && inY) {
          if (Math.abs(y - radarWave(x, t)) < o.ch * 0.6) {
            o.t = 1;
            o.c = 0;
            return;
          }
          if (Math.abs(y - radarWave(x, t - 0.12)) < o.ch * 0.6) {
            o.v = 0.55;
            o.c = 2;
            return;
          }
          if (wrap(x - L, 0.08) < o.cw * 0.5 || wrap(y - 0.25, 0.05) < o.ch * 0.5) {
            o.v = 0.3 * scan;
            o.c = 3;
            o.g = 1;
          }
          return;
        }
        if (inY && (Math.abs(x - L) < o.cw * 0.5 || Math.abs(x - R) < o.cw * 0.5)) {
          o.v = 0.6;
          o.c = 2;
          o.g = 16;
          return;
        }
        if (inX && (Math.abs(y - 0.25) < o.ch * 0.5 || Math.abs(y - 0.75) < o.ch * 0.5)) {
          o.v = 0.6;
          o.c = 2;
          o.g = 3;
          return;
        }
        if (inX && y > 0.8 && y < 0.9) {
          const h = hash(i, j + Math.floor(t * 3));
          if (h > 0.45) {
            o.v = 0.6 * scan;
            o.c = h > 0.9 ? 5 : 1;
            o.g = 3 + Math.floor(h * 8);
          }
        }
      }
    }
  };

  const cache = new WeakMap();
  const atlases = new Map();
  const MAX_ATLASES = 16;
  const o = { v: 0, c: 0, t: 0, g: -1, cw: 0, ch: 0, e: 0, p: 0 };
  const ALPHA = [0.45, 0.65, 0.85, 1];
  const DIM = [0.22, 0.5, 0.66, 1];
  const TG = [2, 2, 7, 7, 9, 10, 1, 8];

  function atlasFor(id, sc, theme, aw, ah, glyphs = 'ascii') {
    const ch = GLYPHS[glyphs] || CH;
    const key = `${id}|${glyphs}|${aw}|${ah}`;
    let a = atlases.get(key);
    if (a) {
      atlases.delete(key);
      atlases.set(key, a);
      return a;
    }
    if (atlases.size >= MAX_ATLASES) atlases.delete(atlases.keys().next().value);
    a = document.createElement('canvas');
    a.width = ch.length * aw;
    a.height = (sc.pal.length + 1) * ah;
    const g = a.getContext('2d');
    g.font = `${Math.max(4, Math.round(ah * 0.74))}px "SF Mono", Menlo, Monaco, Consolas, "Cascadia Mono", monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    [...sc.pal, sc.ink || theme.glyph].forEach((color, r) => {
      g.fillStyle = color;
      for (let c = 1; c < ch.length; c++) {
        g.fillText(ch[c], c * aw + aw / 2, r * ah + ah * 0.54);
      }
    });
    atlases.set(key, a);
    return a;
  }

  function background(w, h, theme, sc, k, cw, ch) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * k);
    c.height = Math.ceil(h * k);
    const g = c.getContext('2d');
    g.scale(k, k);
    if (sc.bg) sc.bg(g, w, h, theme);
    else grad(g, w, h, [[0, theme.sky], [1, theme.floor]]);

    const beam = (x, bw, alpha) => {
      const b = g.createLinearGradient(x, 0, x + bw, 0);
      const hex = Math.round(alpha * 255).toString(16).padStart(2, '0');
      b.addColorStop(0, `${theme.beam}00`);
      b.addColorStop(0.4, `${theme.beam}${hex}`);
      b.addColorStop(0.6, `${theme.beam}${hex}`);
      b.addColorStop(1, `${theme.beam}00`);
      g.fillStyle = b;
      g.fillRect(x, 0, bw, h);
    };
    const a = 0.16;
    beam(-w * 0.1, w * 0.28, a);
    beam(w * 0.82, w * 0.28, a);

    if (ch >= 8) {
      g.strokeStyle = theme.beam;
      g.lineWidth = 1 / k;
      for (let x = 0; x < w; x += cw) {
        g.globalAlpha = 0.025 + 0.06 * Math.min(1, Math.abs(x - w / 2) / (w / 2)) ** 2;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      g.globalAlpha = 0.022;
      for (let y = 0; y < h; y += ch) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
    }
    return c;
  }

  return function draw(ctx, width, height, theme, seconds, strength = 1, calm, fx) {
    if (!(width > 0 && height > 0)) return;
    const glyphs = fx?.glyphs && GLYPHS[fx.glyphs] ? fx.glyphs : 'ascii';
    const sc = SCENES[theme.id] || SCENES.aurora;
    const k = ctx.getTransform().a || 1;
    const base = height > 220 ? SCALES[fx?.scale] || 14 : Math.max(3.5, height / 24);
    const ah = Math.max(3, Math.round(base * k));
    const aw = Math.max(2, Math.round(base * 0.66 * k));
    const cw = aw / k;
    const ch = ah / k;
    const cols = Math.ceil(width / cw);
    const rows = Math.ceil(height / ch);
    const n = cols * rows;
    const A = width / height;
    const half = A / 2;
    const gap = aw >= 6 ? 1 : 0;

    let st = cache.get(ctx);
    if (!st) {
      st = {};
      cache.set(ctx, st);
    }

    const key = `${width}|${height}|${theme.id}|${k}|${glyphs}|${base}`;
    if (st.key !== key) {
      st.key = key;
      st.frameKey = '';
      st.bg = background(width, height, theme, sc, k, cw, ch);
      st.K = new Int32Array(n).fill(-1);
      st.V = new Float32Array(n);
      st.C = new Uint8Array(n);
      st.T = new Uint8Array(n);
      st.G = new Int8Array(n);
      st.layer = st.layer || document.createElement('canvas');
      st.layer.width = cols * aw;
      st.layer.height = rows * ah;
      st.lg = st.layer.getContext('2d');
      st.atlas = atlasFor(theme.id, sc, theme, aw, ah, glyphs);
    }

    const frameKey = `${seconds}|${calm ? `${calm.l},${calm.r},${calm.t ?? ''}` : ''}|${fx?.energy || 0}|${fx?.pulse || 0}`;
    if (st.frameKey !== frameKey) {
      st.frameKey = frameKey;
      const K = st.K;
      const lg = st.lg;
      const atlas = st.atlas;
      const pal = sc.pal;
      const inkRow = pal.length;
      const phase = Math.floor(seconds * 2.2);

      o.cw = cw / height;
      o.ch = ch / height;
      o.e = fx?.energy || 0;
      o.p = fx?.pulse || 0;
      sc.pre?.(seconds, A, o);

      const cl = calm ? calm.l / height : -1;
      const cr = calm ? calm.r / height : -1;
      const topH = calm?.t != null ? calm.t / height : height > 220 ? 38 / height : 0;
      const glowUp = 1 + 0.35 * (fx?.energy || 0);
      const fp = fx?.pulse || 0;
      const rx = cl >= 0 && cr > cl ? (cl + cr) / 2 : half;
      const ry = 0.92;
      const rr = (1 - fp * fp) * Math.hypot(Math.max(rx, A - rx), ry) * 1.05;
      const band = 0.07;
      const amp = 0.45 + 0.75 * fp;
      const V = st.V;
      const C = st.C;
      const T = st.T;
      const G = st.G;

      for (let j = 0, p = 0; j < rows; j++) {
        const y = ((j + 0.5) * ch) / height;
        for (let i = 0; i < cols; i++, p++) {
          const x = ((i + 0.5) * cw) / height;
          o.v = 0;
          o.c = 0;
          o.t = 0;
          o.g = -1;
          sc.f(x, y, seconds, A, o, i, j);
          if (fp > 0 && !o.t) {
            const d = Math.hypot(x - rx, y - ry);
            const q = Math.max(1 - Math.abs(d - rr) / band, 0.55 * (1 - Math.abs(d - rr * 0.72) / band));
            if (q > 0) {
              const rv = q * amp;
              if (rv > o.v) {
                if (o.v < 0.06) o.c = 0;
                o.v = rv;
                o.g = -1;
              }
            }
          }
          V[p] = o.v;
          C[p] = o.c;
          T[p] = o.t ? 1 : 0;
          G[p] = o.g;
        }
      }

      const cls = (q) => (T[q] ? C[q] : V[q] * glowUp > 0.3 ? 32 + C[q] : -1);

      for (let j = 0, p = 0; j < rows; j++) {
        const y = ((j + 0.5) * ch) / height;
        const ey = topH > 0 ? sm(0, 0.035, y - topH) : 1;
        for (let i = 0; i < cols; i++, p++) {
          const x = ((i + 0.5) * cw) / height;
          const ex = cl < 0 ? sm(A * 0.17, A * 0.33, Math.abs(x - half)) : sm(-0.01, 0.1, Math.max(cl - x, x - cr));
          const sketch = ex < 1 && hash(i * 7 + 3, j * 11 + 5) >= ex;
          let tile = T[p];
          let c = C[p];
          let g = 0;
          let b = 3;
          let dl = 3;

          if (sketch) {
            tile = 0;
            const me = cls(p);
            if (me >= 0) {
              const up = j > 0 && cls(p - cols) !== me;
              const dn = j < rows - 1 && cls(p + cols) !== me;
              const lf = i > 0 && cls(p - 1) !== me;
              const rt = i < cols - 1 && cls(p + 1) !== me;
              c = me & 31;
              const sides = up + dn + lf + rt;
              if (sides > 2) {
                g = 1;
                dl = 1;
              } else if (sides) {
                g = (up && lf) || (dn && rt) ? 17 : (up && rt) || (dn && lf) ? 18 : up || dn ? 3 : 16;
                dl = 1;
              } else if (me < 32 && (i + 2 * j) % 4 === 0) {
                g = 1;
                b = 2;
                dl = 0;
              }
            }
            if (ey < 1 && hash(i, j * 3) > ey) g = 0;
          } else {
            if (tile && hash(i * 3 + 1, j * 5 + 2) > ey * 1.8) {
              tile = 0;
              V[p] = 0.5;
              G[p] = hash(i, j) > 0.45 ? 2 : 1;
            }
            if (tile) {
              g = G[p] >= 0 ? G[p] : TG[Math.floor(hash(i + (hash(i, j + phase * 31) > 0.88 ? phase : 0), j) * TG.length)];
            } else {
              const v = V[p] * glowUp * ey;
              g = v < 0.06 ? 0 : G[p] >= 0 ? (v > 0.12 ? G[p] : 0) : Math.min(11, 1 + Math.floor(v * 11));
              b = v > 0.7 ? 3 : v > 0.45 ? 2 : v > 0.25 ? 1 : 0;
            }
          }

          if (ey <= 0) {
            g = 0;
            tile = 0;
          }

          const shade = tile && ((p * 2654435761) >>> 0) % 3 === 0 ? 1 : 0;
          const kk = g ? g | (c << 5) | (tile << 9) | (b << 10) | (shade << 12) | (dl << 13) : 0;
          if (kk === K[p]) continue;
          K[p] = kk;

          const X = i * aw;
          const Y = j * ah;
          lg.clearRect(X, Y, aw, ah);
          if (!g) continue;
          if (tile) {
            lg.globalAlpha = shade ? 0.78 : 0.94;
            lg.fillStyle = pal[c];
            lg.fillRect(X + gap, Y + gap, aw - gap, ah - gap);
            lg.globalAlpha = sc.inkA || 0.5;
            lg.drawImage(atlas, g * aw, inkRow * ah, aw, ah, X, Y, aw, ah);
          } else {
            lg.globalAlpha = ALPHA[b] * DIM[dl];
            lg.drawImage(atlas, g * aw, c * ah, aw, ah, X, Y, aw, ah);
          }
        }
      }
    }

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.drawImage(st.bg, 0, 0, width, height);
    ctx.globalAlpha = strength;
    ctx.drawImage(st.layer, 0, 0, cols * cw, rows * ch);
    ctx.restore();
  };
})();
