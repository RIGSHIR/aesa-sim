// L5 · 脉冲多普勒：慢时间 FFT → 距离-多普勒图（Range-Doppler map）
const C = 299792458;
const LAMBDA = 0.03;     // 10 GHz
const DR = 30;           // 距离门宽 30 m（fs = 5 MHz）
const NR = 256;          // 距离门数 → 7.68 km

const TARGETS = [
  { id: 'T1', R: 1.2, v: 90, A: 1.0 },      // 可调
  { id: 'T2', R: 2.4, v: 200, A: 0.9 },
  { id: 'T3', R: 3.6, v: -60, A: 0.8 },
  { id: 'T4', R: 5.0, v: 260, A: 0.7 },
  { id: 'T5', R: 6.4, v: -180, A: 0.85 },
];

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const sinc = (x) => (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

const CMAP = [
  [0.00, 4, 6, 16],
  [0.25, 16, 30, 74],
  [0.50, 18, 92, 170],
  [0.70, 42, 192, 205],
  [0.85, 250, 220, 90],
  [1.00, 255, 252, 240],
];
function colorAt(t) {
  let i = 0;
  while (i < CMAP.length - 2 && t > CMAP[i + 1][0]) i++;
  const a = CMAP[i], b = CMAP[i + 1];
  const f = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
  return [
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
    a[3] + (b[3] - a[3]) * f,
  ];
}

export function initL5(root) {
  const $ = (s) => root.querySelector(s);
  const canvas = $('#l5-rd');
  const inPrf = $('#l5-prf'), inM = $('#l5-m'), inV = $('#l5-v1'), inR = $('#l5-r1'), inCl = $('#l5-clutter');
  const elPrf = $('#l5-prf-val'), elV = $('#l5-v1-val'), elR = $('#l5-r1-val');
  const elRunamb = $('#l5-runamb'), elVunamb = $('#l5-vunamb'), elDr = $('#l5-dr'), elDv = $('#l5-dv'), elT1 = $('#l5-t1');

  const st = { prf: 20, M: 64, v1: 90, r1: 1.2, clutter: false };
  let offCv = null;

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

  function ensureOff(w, h) {
    if (!offCv) offCv = document.createElement('canvas');
    if (offCv.width !== w) offCv.width = w;
    if (offCv.height !== h) offCv.height = h;
    return offCv;
  }

  // ---------------- 信号处理 ----------------
  function computeRD() {
    const PRF = st.prf * 1000;
    const M = st.M;
    const Runamb = C / (2 * PRF);         // m
    const vmax = (LAMBDA * PRF) / 4;      // m/s

    const targets = TARGETS.map((t, i) => {
      const R = i === 0 ? st.r1 : t.R;
      const v = i === 0 ? st.v1 : t.v;
      const fd = (2 * v) / LAMBDA;
      const fdAlias = fd - PRF * Math.round(fd / PRF);
      const vmeas = (fdAlias * LAMBDA) / 2;
      const rMeas = (((R * 1000) % Runamb) + Runamb) % Runamb;
      return {
        id: t.id, A: t.A, R, v,
        rfold: rMeas, vmeas,
        rFolded: R * 1000 > Runamb, vFolded: Math.abs(v) > vmax + 1e-6,
      };
    });

    const spec = new Float32Array(NR * M);
    const re = new Float64Array(M), im = new Float64Array(M);
    const win = new Float64Array(M);
    for (let m = 0; m < M; m++) win[m] = 0.5 - 0.5 * Math.cos((2 * Math.PI * m) / (M - 1));

    // 地杂波：每个距离门一个随机相位的零多普勒散射体
    const clutter = new Float64Array(NR);
    if (st.clutter) {
      for (let n = 0; n < NR; n++) {
        clutter[n] = 0.35 + 0.55 * Math.random();
      }
    }

    for (let n = 0; n < NR; n++) {
      re.fill(0); im.fill(0);
      for (const t of targets) {
        const n0 = t.rfold / DR;
        const dx = n - n0;
        if (Math.abs(dx) > 30) continue;
        const a = t.A * Math.pow(sinc(dx), 2);
        if (a < 1e-4) continue;
        const ph = (2 * Math.PI * (2 * t.v)) / (LAMBDA * PRF);
        for (let m = 0; m < M; m++) {
          const p = ph * m;
          re[m] += a * Math.cos(p);
          im[m] += a * Math.sin(p);
        }
      }
      if (st.clutter) {
        const a = clutter[n];
        for (let m = 0; m < M; m++) re[m] += a;
      }
      // 热噪声（复高斯近似，σ≈0.1）
      for (let m = 0; m < M; m++) {
        re[m] += (Math.random() - 0.5) * 0.34;
        im[m] += (Math.random() - 0.5) * 0.34;
      }
      for (let m = 0; m < M; m++) { re[m] *= win[m]; im[m] *= win[m]; }
      fft(re, im);
      for (let j = 0; j < M; j++) {
        const row = (((M / 2 - j) % M) + M) % M;
        spec[row * NR + n] = re[j] * re[j] + im[j] * im[j];
      }
    }

    return { spec, M, PRF, Runamb, vmax, targets };
  }

  // ---------------- 绘制 ----------------
  function draw(res) {
    const { ctx, w, h } = fit(canvas);
    ctx.clearRect(0, 0, w, h);

    const padL = 66, padR = 20, padT = 18, padB = 44;
    const px0 = padL, py0 = padT;
    const pw = w - padL - padR, ph = h - padT - padB;
    const M = res.M;

    // 热图
    const off = ensureOff(NR, M);
    const octx = off.getContext('2d');
    const img = octx.createImageData(NR, M);
    const data = img.data;
    let max = 0;
    for (let i = 0; i < NR * M; i++) if (res.spec[i] > max) max = res.spec[i];
    const ref = max || 1;
    for (let i = 0; i < NR * M; i++) {
      const db = 10 * Math.log10(res.spec[i] / ref + 1e-12);
      const t = Math.max(0, Math.min(1, (db + 45) / 45));
      const c = colorAt(t);
      data[i * 4] = c[0]; data[i * 4 + 1] = c[1]; data[i * 4 + 2] = c[2]; data[i * 4 + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, px0, py0, pw, ph);
    ctx.imageSmoothingEnabled = true;
    ctx.strokeStyle = '#24395e';
    ctx.lineWidth = 1;
    ctx.strokeRect(px0 + 0.5, py0 + 0.5, pw - 1, ph - 1);

    // 轴：x = 距离 (km)
    const kmMax = (NR * DR) / 1000;
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#5e7a9e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let km = 0; km <= 7; km++) {
      const x = px0 + (pw * km) / kmMax;
      ctx.beginPath(); ctx.moveTo(x, py0 + ph); ctx.lineTo(x, py0 + ph + 4);
      ctx.strokeStyle = '#2a4067'; ctx.stroke();
      ctx.fillText(String(km), x, py0 + ph + 8);
    }
    ctx.fillText('距离 (km)', px0 + pw / 2, py0 + ph + 24);

    // R_unamb 竖线（PRF 高时落在图内）
    const runambKm = res.Runamb / 1000;
    if (runambKm < kmMax) {
      const rx = px0 + (pw * res.Runamb) / (NR * DR);
      ctx.beginPath();
      ctx.moveTo(rx, py0);
      ctx.lineTo(rx, py0 + ph);
      ctx.strokeStyle = 'rgba(255,170,90,0.85)';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,190,120,0.95)';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('R_unamb ' + runambKm.toFixed(2) + ' km', rx + 4, py0 + 6);
    }

    // 轴：y = 速度 (m/s)
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const vv = res.vmax * (1 - k / 2);
      const y = py0 + (ph * k) / 4;
      ctx.fillText(vv.toFixed(0), px0 - 6, y);
    }
    ctx.save();
    ctx.translate(14, py0 + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#5e7a9e';
    ctx.fillText('多普勒速度 (m/s)', 0, 0);
    ctx.restore();

    // 目标标记
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const t of res.targets) {
      const x = px0 + (pw * t.rfold) / (NR * DR);
      const y = py0 + ph * (0.5 - t.vmeas / (2 * res.vmax));
      const folded = t.rFolded || t.vFolded;
      ctx.strokeStyle = folded ? 'rgba(255,170,80,0.9)' : 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash(folded ? [4, 3] : []);
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = folded ? '#ffc27a' : '#ffffff';
      ctx.fillText(t.id + (folded ? ' ⤮' : ''), x + 13, y - 12);
    }

    // 图例：dB 标尺
    const lx = px0 + pw - 150, ly = py0 + 10;
    const cg = ctx.createLinearGradient(lx, 0, lx + 100, 0);
    for (let i = 0; i <= 10; i++) {
      const c = colorAt(i / 10);
      cg.addColorStop(i / 10, 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')');
    }
    ctx.fillStyle = cg;
    ctx.fillRect(lx, ly, 100, 7);
    ctx.fillStyle = '#5e7a9e';
    ctx.textAlign = 'left';
    ctx.fillText('0 dB', lx - 34, ly + 4);
    ctx.textAlign = 'right';
    ctx.fillText('-45 dB', lx + 100, ly + 18);
  }

  // ---------------- 更新 ----------------
  function update() {
    elPrf.textContent = st.prf + ' kHz';
    elV.textContent = (st.v1 >= 0 ? '+' : '') + st.v1 + ' m/s';
    elR.textContent = st.r1.toFixed(2) + ' km';

    const res = computeRD();

    elRunamb.textContent = (res.Runamb / 1000).toFixed(2) + ' km';
    elVunamb.textContent = '±' + res.vmax.toFixed(0) + ' m/s';
    elDr.textContent = DR + ' m';
    elDv.textContent = ((LAMBDA * res.PRF) / (2 * st.M)).toFixed(1) + ' m/s';

    const t1 = res.targets[0];
    let msg = '正常';
    if (t1.vFolded) msg = '速度折叠 → ' + t1.vmeas.toFixed(0) + ' m/s';
    if (t1.rFolded) msg = '距离折叠 → ' + (t1.rfold / 1000).toFixed(2) + ' km';
    if (t1.vFolded && t1.rFolded) msg = '距离+速度 均折叠';
    elT1.textContent = msg;
    elT1.classList.toggle('warn', t1.vFolded || t1.rFolded);

    draw(res);
  }

  inPrf.addEventListener('input', () => { st.prf = +inPrf.value; update(); });
  inM.addEventListener('change', () => { st.M = +inM.value; update(); });
  inV.addEventListener('input', () => { st.v1 = +inV.value; update(); });
  inR.addEventListener('input', () => { st.r1 = +inR.value; update(); });
  inCl.addEventListener('change', () => { st.clutter = inCl.checked; update(); });

  new ResizeObserver(() => update()).observe(root);
  update();
  return { update };
}
