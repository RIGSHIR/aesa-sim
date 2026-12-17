import { makeWindow } from '../core/windows.js';
import { ulaCurve, analyzeCurve, gratingAngles } from '../core/array.js';

export function initL1(root) {
  const $ = (s) => root.querySelector(s);
  const cvPolar = $('#l1-polar');
  const cvArray = $('#l1-array');
  const inN = $('#l1-n'), inD = $('#l1-d'), inScan = $('#l1-scan'), inWin = $('#l1-win'), inAuto = $('#l1-auto');
  const inR0 = $('#l1-r0');
  const elN = $('#l1-n-val'), elD = $('#l1-d-val'), elScan = $('#l1-scan-val'), elR0 = $('#l1-r0-val');
  const elHpbw = $('#l1-hpbw'), elSll = $('#l1-sll'), elGrating = $('#l1-grating'), elPeak = $('#l1-peak');

  const st = { N: 32, d: 0.5, scan: 0, win: 'uniform', auto: false, r0: 200 };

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

  function update() {
    elN.textContent = st.N;
    elD.textContent = st.d.toFixed(2);
    elScan.textContent = st.scan.toFixed(1) + '°';
    elR0.textContent = st.r0 + ' km';

    const taper = makeWindow(st.win, st.N);
    const curve = ulaCurve(st.N, st.d, st.scan, taper);
    const info = analyzeCurve(curve, st.scan);
    const gl = gratingAngles(st.d, st.scan);

    elHpbw.textContent = info.hpbw.toFixed(2) + '°';
    elSll.textContent = isFinite(info.sll) ? info.sll.toFixed(1) + ' dB' : '—';
    elSll.classList.toggle('warn', isFinite(info.sll) && info.sll > -20);
    elPeak.textContent = info.peakTheta.toFixed(1) + '°';

    if (gl.length) {
      elGrating.textContent = '有 @ ' + gl.slice(0, 2).map((v) => v.toFixed(0) + '°').join(', ');
      elGrating.classList.add('warn');
    } else {
      elGrating.textContent = '无';
      elGrating.classList.remove('warn');
    }

    drawPolar(cvPolar, curve, info, st);
    drawArray(cvArray, st, taper, info);
  }

  function drawPolar(cv, curve, info, st) {
    const { ctx, w, h } = fit(cv);
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const R = Math.min(w * 0.44, h * 0.86);
    const cy = h * 0.5 + R * 0.5;

    // 背景
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    bg.addColorStop(0, '#0b1730');
    bg.addColorStop(1, '#050912');
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.arc(cx, cy, R, Math.PI, 2 * Math.PI);
    ctx.closePath();
    ctx.fillStyle = bg;
    ctx.fill();

    // 距离环（km）：半径 ∝ 探测距离 R(θ) = R₀·|AF(θ)|/|AF|max
    ctx.lineWidth = 1;
    const NRING = 5;
    for (let k = 1; k <= NRING; k++) {
      const rr = (R * k) / NRING;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, Math.PI, 2 * Math.PI);
      ctx.strokeStyle = k === NRING ? '#2a4067' : '#182a46';
      ctx.stroke();
      ctx.fillStyle = '#4b6488';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      const la = -Math.PI / 4;
      ctx.textAlign = 'right';
      ctx.fillText(Math.round((st.r0 * k) / NRING) + 'km', cx + rr * Math.sin(la) - 3, cy - rr * Math.cos(la) - 3);
    }

    // 角度射线
    for (let a = -90; a <= 90; a += 30) {
      const rad = (a * Math.PI) / 180;
      const sx = Math.sin(rad), sy = -Math.cos(rad);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * sx, cy + R * sy);
      ctx.strokeStyle = a === 0 ? '#22385c' : '#16243a';
      ctx.stroke();
      ctx.fillStyle = '#5e7a9e';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(a + '°', cx + (R + 17) * sx, cy + (R + 17) * sy);
    }

    // 方向图
    const { theta, mag } = curve;
    const peak = info.peak || 1;
    const pts = [];
    for (let i = 0; i < theta.length; i++) {
      const rr = R * (mag[i] / peak);            // R(θ) ∝ |AF(θ)|
      const rad = (theta[i] * Math.PI) / 180;
      pts.push([cx + rr * Math.sin(rad), cy - rr * Math.cos(rad)]);
    }

    // 填充
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (const p of pts) ctx.lineTo(p[0], p[1]);
    ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, 'rgba(79,209,255,0.03)');
    g.addColorStop(0.7, 'rgba(79,209,255,0.10)');
    g.addColorStop(1, 'rgba(255,214,102,0.32)');
    ctx.fillStyle = g;
    ctx.fill();

    // 描边
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.strokeStyle = '#57d7ff';
    ctx.lineWidth = 1.8;
    ctx.shadowColor = '#2ea8ff';
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 主瓣方向指示
    const pk = (info.peakTheta * Math.PI) / 180;
    const px = cx + R * Math.sin(pk), py = cy - R * Math.cos(pk);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, py);
    ctx.strokeStyle = 'rgba(255,214,102,0.35)';
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    // 主瓣顶标记
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, 2 * Math.PI);
    ctx.fillStyle = '#ffd666';
    ctx.fill();
  }

  function drawArray(cv, st, taper, info) {
    const { ctx, w, h } = fit(cv);
    ctx.clearRect(0, 0, w, h);

    const N = st.N;
    const pad = 28;
    const pitch = Math.min(18, (w - 2 * pad) / N);
    const total = pitch * N;
    const x0 = (w - total) / 2;
    const yc = h * 0.52;
    const bw = Math.max(2, pitch * 0.62);
    const bh = 30;
    let wmax = 0;
    for (let i = 0; i < N; i++) wmax = Math.max(wmax, taper[i]);

    const kd = 2 * Math.PI * st.d;
    const s0 = Math.sin((st.scan * Math.PI) / 180);

    for (let n = 0; n < N; n++) {
      const ph = -kd * n * s0;                     // 阵元相位
      const hue = ((((ph * 180) / Math.PI) % 360 + 540) % 360);
      const light = 26 + 34 * (taper[n] / wmax);
      ctx.fillStyle = `hsl(${hue.toFixed(0)}, 82%, ${light.toFixed(0)}%)`;
      ctx.fillRect(x0 + n * pitch + (pitch - bw) / 2, yc - bh / 2, bw, bh);
    }

    // 波束方向箭头
    const cx = w / 2;
    const ang = (st.scan * Math.PI) / 180;
    const len = Math.min(h * 0.42, 70);
    const ex = cx + Math.sin(ang) * len;
    const ey = yc - bh / 2 - 6 - Math.cos(ang) * len * 0.55;
    ctx.beginPath();
    ctx.moveTo(cx, yc - bh / 2 - 6);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = 'rgba(255,214,102,0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey, 3, 0, 2 * Math.PI);
    ctx.fillStyle = '#ffd666';
    ctx.fill();

    // 相位差文字
    const dphi = (-kd * s0 * 180) / Math.PI;
    ctx.fillStyle = '#5e7a9e';
    ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`阵元相位差 Δφ = ${dphi.toFixed(1)}°  (N=${N}, d/λ=${st.d.toFixed(2)})`, pad, h - 16);
  }

  // ---- 事件 ----
  inN.addEventListener('input', () => { st.N = +inN.value; update(); });
  inD.addEventListener('input', () => { st.d = +inD.value; update(); });
  inScan.addEventListener('input', () => { st.scan = +inScan.value; update(); });
  inWin.addEventListener('change', () => { st.win = inWin.value; update(); });
  inR0.addEventListener('input', () => { st.r0 = +inR0.value; update(); });
  inAuto.addEventListener('change', () => { st.auto = inAuto.checked; });

  // ---- 动画循环（按标签页启停）----
  let prev = performance.now();
  let actFlag = true, rafId = 0;
  function loop(ts) {
    if (!actFlag) { rafId = 0; return; }
    if (st.auto) {
      // ±60° 三角波扫描，8 秒往返
      const T = 8000;
      const p = ((ts % T) / T) * 4;
      const tri = p < 1 ? p : p < 3 ? 2 - p : p - 4; // -1..1
      st.scan = +(60 * tri).toFixed(1);
      inScan.value = st.scan;
      update();
    }
    prev = ts;
    rafId = requestAnimationFrame(loop);
  }
  function setAct(v) {
    if (v === actFlag) return;
    actFlag = v;
    if (v) { prev = performance.now(); if (!rafId) rafId = requestAnimationFrame(loop); }
    else { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  }

  const ro = new ResizeObserver(() => update());
  ro.observe(root);

  update();
  rafId = requestAnimationFrame(loop);
  return { update, setAct };
}
