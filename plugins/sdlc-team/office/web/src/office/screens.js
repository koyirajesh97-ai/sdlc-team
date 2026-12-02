// Canvas textures for monitors, the meeting-room screen and the standup whiteboard.
import * as THREE from 'three';

const W = 256, H = 160;
function canvas(w = W, h = H) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }

// a long pseudo program: each line is a list of [indent, [width, colour]...]
const PALETTE = ['#8FA1B3', '#C792EA', '#C3E88D', '#82AAFF', '#F78C6C', '#8FA1B3', '#8FA1B3', '#FFCB6B'];
function program(seed) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const lines = [];
  let indent = 0;
  for (let i = 0; i < 240; i++) {
    if (rnd() < 0.12 && indent > 0) indent--;
    const toks = [];
    const n = 1 + Math.floor(rnd() * 5);
    for (let k = 0; k < n; k++) toks.push([8 + Math.floor(rnd() * 34), PALETTE[Math.floor(rnd() * PALETTE.length)]]);
    lines.push([indent, rnd() < 0.08 ? [] : toks]);
    if (rnd() < 0.18 && indent < 4) indent++;
  }
  return lines;
}

function makeCode(seed) {
  const c = canvas(), g = c.getContext('2d');
  const lines = program(seed);
  const t = tex(c);
  let offset = 0, typed = 0;
  const draw = () => {
    g.fillStyle = '#1D232A'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#252D36'; g.fillRect(0, 0, 22, H);
    const first = Math.floor(offset);
    for (let r = 0; r < 18; r++) {
      const li = (first + r) % lines.length;
      const [ind, toks] = lines[li];
      const y = 6 + r * 9 - (offset % 1) * 9;
      g.fillStyle = '#4B5866'; g.fillRect(6, y + 2, 10, 3);
      let x = 28 + ind * 12;
      const isLast = r === 15;
      toks.forEach(([w, col], k) => {
        if (isLast && k > typed) return;
        g.fillStyle = col; g.fillRect(x, y + 1, w, 5); x += w + 5;
      });
      if (isLast) { g.fillStyle = '#E6EDF3'; g.fillRect(x, y, 2, 7); }
    }
  };
  draw();
  return {
    texture: t,
    step() { typed++; if (typed > 5) { typed = 0; offset += 1; } draw(); t.needsUpdate = true; }
  };
}

function staticTex(paint) { const c = canvas(), g = c.getContext('2d'); paint(g); return tex(c); }

export function makeScreens() {
  const code = [makeCode(7), makeCode(1234), makeCode(98765)];
  const web = staticTex((g) => {
    g.fillStyle = '#F7F8FA'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#DDE2E8'; g.fillRect(0, 0, W, 16);
    g.fillStyle = '#FFFFFF'; g.fillRect(40, 26, 176, 16); g.strokeStyle = '#B9C2CC'; g.strokeRect(40, 26, 176, 16);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = '#3F6FB5'; g.fillRect(24, 56 + i * 25, 120 - i * 12, 6);
      g.fillStyle = '#A9B3BE'; g.fillRect(24, 66 + i * 25, 200, 3); g.fillRect(24, 72 + i * 25, 160, 3);
    }
  });
  const doc = staticTex((g) => {
    g.fillStyle = '#FBFBF8'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#2E3A46'; g.fillRect(24, 16, 120, 9);
    for (let i = 0; i < 12; i++) { g.fillStyle = i % 5 === 0 ? '#5E6B78' : '#B6BEC6'; g.fillRect(24, 36 + i * 9, i % 5 === 0 ? 90 : 190 - (i * 13) % 60, 4); }
  });
  const idle = staticTex((g) => {
    const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#30465A'); gr.addColorStop(1, '#1F2C38');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.arc(W / 2, H / 2, 10, 0, Math.PI * 2); g.fill();
  });
  const off = staticTex((g) => { g.fillStyle = '#14171A'; g.fillRect(0, 0, W, H); });
  return { code, web, doc, idle, off };
}

export function slideTexture(title, presenter) {
  const c = canvas(512, 288), g = c.getContext('2d');
  g.fillStyle = '#F5F6F2'; g.fillRect(0, 0, 512, 288);
  g.fillStyle = '#3B7D6E'; g.fillRect(0, 0, 14, 288);
  g.fillStyle = '#1E2A33'; g.font = '600 30px "Schibsted Grotesk Variable", system-ui, sans-serif';
  wrap(g, title || 'Sprint demo', 44, 70, 430, 36, 3);
  g.fillStyle = '#5C6B77'; g.font = '400 20px "Schibsted Grotesk Variable", system-ui, sans-serif';
  if (presenter) g.fillText(`Presented by ${presenter}`, 44, 230);
  return tex(c);
}

export function boardTexture(counts) {
  const c = canvas(512, 256), g = c.getContext('2d');
  g.fillStyle = '#FAFAF7'; g.fillRect(0, 0, 512, 256);
  const cols = ['To do', 'In progress', 'Review', 'QA', 'Done'];
  const colors = ['#F3E39A', '#A9D3E8', '#D9C2EC', '#F2C3A8', '#BFE3C0'];
  cols.forEach((name, i) => {
    const x = 10 + i * 100;
    g.fillStyle = '#C9CED3'; g.fillRect(x + 96, 12, 1, 232);
    g.fillStyle = '#44525E'; g.font = '600 15px "Schibsted Grotesk Variable", system-ui, sans-serif'; g.fillText(name, x + 4, 28);
    const n = Math.min(counts[i] || 0, 12);
    for (let k = 0; k < n; k++) {
      const cx = x + 6 + (k % 2) * 44, cy = 40 + Math.floor(k / 2) * 34;
      g.fillStyle = colors[i]; g.fillRect(cx, cy, 38, 28);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(cx + 5, cy + 8, 26, 3); g.fillRect(cx + 5, cy + 15, 18, 3);
    }
  });
  return tex(c);
}

function wrap(g, text, x, y, maxW, lh, maxLines) {
  const words = String(text).split(/\s+/); let line = '', n = 0;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; if (++n >= maxLines - 1) break; } else line = test;
  }
  if (line) g.fillText(line.length > 40 ? `${line.slice(0, 38)}…` : line, x, y);
}
