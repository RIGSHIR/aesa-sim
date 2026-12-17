// L4 · PPI 场景：扫描 + 检测 + 余辉

const DEG = Math.PI / 180;
const RMAX = 100;          // 最大距离 km
const SNR_REF = 20;        // 参考：R=50km, σ=1m² 时 20dB
const THR_BASE = 13;       // 检测门限 dB

const TARGETS = [
  { id: 'T1', r: 35, az: 40,  sigma: 4 },
  { id: 'T2', r: 70, az: 110, sigma: 2 },
  { id: 'T3', r: 95, az: 200, sigma: 1 },
  { id: 'T4', r: 55, az: 280, sigma: 0.5 },
  { id: 'T5', r: 22, az: 325, sigma: 10 },
  { id: 'T6', r: 48, az: 155, sigma: 0.2 },
];

// 雷达方程（示意）：SNR ∝ σ / R⁴
function targetSnr(t) {
  return SNR_REF + 10 * Math.log10(t.sigma) + 40 * Math.log10(50 / t.r);
}

export function initL4(root) {
  const $ = (s) => root.querySelector(s);
  const canvas = $('#l4-ppi');
  const elRpm = $('#l4-rpm-val'), elBw = $('#l4-bw-val'), elNoise = $('#l4-noise-val');
  const elAngle = $('#l4-angle'), elDet = $('#l4-det');
  const elList = $('#l4-list');

  const st = { periodSec: 6, bw: 2.0, noise: 0, paused: false };
  let angle = 0;          // 当前扫描角（度，0=正北，顺时针）
  const blips = [];       // { t, born }
  let lastFrame = 0;

  // ---- 目标列表 DOM ----
  const rows = TARGETS.map((t) => {
    const div = document.createElement('div');
    div.className = 'tgt';
    div.innerHTML = '<span class="tid">' + t.id + '</span>' +
      '<span>' + t.r + ' km</span><span>' + String(t.az).padStart(3, '0') + '°</span>' +
      '<span class="snr">' + targetSnr(t).toFixed(1) + ' dB</span>';
    elList.appendChild(div);
    return div;
  });

  function fit(cv) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = cv.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function angDiff(a, b) {
    let d = Math.abs(a - b) % 360;
    if (d > 180) d = 360 - d;
    return d;
  }

  function draw(now) {
    const { ctx, w, h } = fit(canvas);
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2 + 8;
    const R = Math.min(w, h) * 0.46;

    // 底盘
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    bg.addColorStop(0, '#07211a');
    bg.addColorStop(1, '#020a07');
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, 2 * Math.PI);
    ctx.fillStyle = bg;
    ctx.fill();

    // 距离环
    ctx.lineWidth = 1;
    for (let k = 1; k <= 5; k++) {
      const rr = (R * k) / 5;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, 2 * Math.PI);
      ctx.strokeStyle = k === 5 ? 'rgba(80,190,130,0.45)' : 'rgba(60,150,110,0.22)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(90,180,130,0.6)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText((k * 20) + '', cx + 4, cy - rr - 2);
    }

    // 方位线
    for (let a = 0; a < 360; a += 30) {
      const rad = (a - 90) * DEG;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * Math.cos(rad), cy + R * Math.sin(rad));
      ctx.strokeStyle = 'rgba(60,150,110,0.18)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(90,180,130,0.65)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(a).padStart(3, '0'), cx + (R + 14) * Math.cos(rad), cy + (R + 14) * Math.sin(rad));
    }

    // 扫描余辉（在光束后面留一段渐隐）
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const trailDeg = 28;
    const steps = 28;
    for (let i = 0; i < steps; i++) {
      const a0 = (angle - (i / steps) * trailDeg - 90) * DEG;
      const a1 = (angle - ((i + 1) / steps) * trailDeg - 90) * DEG;
      const al = 0.10 * Math.pow(1 - i / steps, 2.2);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, Math.min(a0, a1), Math.max(a0, a1));
      ctx.closePath();
      ctx.fillStyle = 'rgba(70,255,150,' + al.toFixed(4) + ')';
      ctx.fill();
    }
    // 当前光束
    const hbw = st.bw * DEG / 2;
    const radNow = (angle - 90) * DEG;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, radNow - hbw, radNow + hbw);
    ctx.closePath();
    ctx.fillStyle = 'rgba(120,255,180,0.20)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + R * Math.cos(radNow), cy + R * Math.sin(radNow));
    ctx.strokeStyle = 'rgba(160,255,200,0.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    // 中心
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, 2 * Math.PI);
    ctx.fillStyle = '#8dffbe';
    ctx.fill();

    // 余辉 blip
    for (let i = blips.length - 1; i >= 0; i--) {
      const b = blips[i];
      const age = (now - b.born) / 1000;
      if (age > 7) { blips.splice(i, 1); continue; }
      const t = TARGETS[b.t];
      const r = (t.r / RMAX) * R;
      const rad = (t.az - 90) * DEG;
      const x = cx + r * Math.cos(rad), y = cy + r * Math.sin(rad);
      const alpha = Math.exp(-age / 2.4);
      // 光晕
      const g = ctx.createRadialGradient(x, y, 0, x, y, 14);
      g.addColorStop(0, 'rgba(190,255,210,' + (0.95 * alpha).toFixed(3) + ')');
      g.addColorStop(0.35, 'rgba(80,255,150,' + (0.45 * alpha).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(80,255,150,0)');
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, 2 * Math.PI);
      ctx.fillStyle = g;
      ctx.fill();
      // 核心
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(235,255,240,' + alpha.toFixed(3) + ')';
      ctx.fill();
      // 标签
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(190,255,210,' + (0.8 * alpha).toFixed(3) + ')';
      ctx.fillText(t.id, x + 10, y - 8);
    }
  }

  let actFlag = true, rafId = 0;
  function tick(ts) {
    if (!actFlag) { rafId = 0; return; }
    const now = ts;
    const dt = lastFrame ? Math.min(0.1, (ts - lastFrame) / 1000) : 0;
    lastFrame = ts;

    if (!st.paused) {
      angle = (angle + (360 / st.periodSec) * dt) % 360;
      for (let i = 0; i < TARGETS.length; i++) {
        const t = TARGETS[i];
        const snr = targetSnr(t);
        const thr = THR_BASE + st.noise;
        if (snr >= thr && angDiff(angle, t.az) < st.bw / 2 + 0.05) {
          const last = blips.find((b) => b.t === i);
          if (!last || now - last.born > 1500) blips.push({ t: i, born: now });
        }
      }
    }

    // 面板读数
    elAngle.textContent = angle.toFixed(1) + '°';
    elDet.textContent = blips.length;

    // 列表高亮：近期检测到的
    const recently = new Set(blips.filter((b) => now - b.born < 2500).map((b) => b.t));
    for (let i = 0; i < rows.length; i++) rows[i].classList.toggle('seen', recently.has(i));

    draw(now);
    rafId = requestAnimationFrame(tick);
  }

  $('#l4-rpm').addEventListener('input', (e) => { st.periodSec = +e.target.value; elRpm.textContent = e.target.value + ' s/圈'; });
  $('#l4-bw').addEventListener('input', (e) => { st.bw = +e.target.value; elBw.textContent = (+e.target.value).toFixed(1) + '°'; });
  $('#l4-noise').addEventListener('input', (e) => { st.noise = +e.target.value; elNoise.textContent = e.target.value + ' dB'; });
  $('#l4-pause').addEventListener('change', (e) => { st.paused = e.target.checked; });

  function setAct(v) {
    if (v === actFlag) return;
    actFlag = v;
    if (v) { lastFrame = 0; if (!rafId) rafId = requestAnimationFrame(tick); }
    else { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  }

  new ResizeObserver(() => draw(performance.now())).observe(root);
  rafId = requestAnimationFrame(tick);
  return { setAct };
}
