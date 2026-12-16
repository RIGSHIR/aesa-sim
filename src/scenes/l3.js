import { makeWindow } from '../core/windows.js';
import { choleskySolveHermitian } from '../core/linalg.js';

const DEG = Math.PI / 180;
const DB_RANGE = 50;

export function initL3(root) {
  const $ = (s) => root.querySelector(s);
  const canvas = $('#l3-plot');
  const elN = $('#l3-n-val'), elS = $('#l3-s-val'), elI = $('#l3-i-val');
  const elSnr = $('#l3-snr-val'), elInr = $('#l3-inr-val'), elLoad = $('#l3-load-val');
  const elSinrSt = $('#l3-sinr-st'), elSinrAd = $('#l3-sinr-ad');
  const elGain = $('#l3-gain'), elNull = $('#l3-null');

  const st = { N: 16, d: 0.5, thS: 0, thI: 25, snr: 20, inr: 30, loadDb: 0, mvdr: true };

  function steer(thetaDeg, N, d) {
    const re = new Float64Array(N), im = new Float64Array(N);
    const k = 2 * Math.PI * d * Math.sin(thetaDeg * DEG);
    for (let n = 0; n < N; n++) { re[n] = Math.cos(k * n); im[n] = Math.sin(k * n); }
    return { re, im };
  }

  function addSource(Rre, Rim, n, a, power) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const re = a.re[i] * a.re[j] + a.im[i] * a.im[j];
        const im = a.im[i] * a.re[j] - a.re[i] * a.im[j];
        Rre[i * n + j] += power * re;
        Rim[i * n + j] += power * im;
      }
    }
  }

  // 复数点积 conj(u) · v
  function inner(ur, ui, vr, vi, n) {
    let re = 0, im = 0;
    for (let k = 0; k < n; k++) {
      re += ur[k] * vr[k] + ui[k] * vi[k];
      im += ur[k] * vi[k] - ui[k] * vr[k];
    }
    return [re, im];
  }

  function compute() {
    const N = st.N, d = st.d;
    const as = steer(st.thS, N, d);
    const ai = steer(st.thI, N, d);
    const sigmaN = 1;
    const ps = sigmaN * Math.pow(10, st.snr / 10);
    const pi = sigmaN * Math.pow(10, st.inr / 10);
    const load = sigmaN * Math.pow(10, st.loadDb / 10);

    // R = pi * ai ai^H + (sigmaN + load) I   （干扰 + 噪声，不含信号 —— MVDR 的标准做法）
    const Rre = new Float64Array(N * N), Rim = new Float64Array(N * N);
    addSource(Rre, Rim, N, ai, pi);
    for (let i = 0; i < N; i++) Rre[i * N + i] += sigmaN + load;

    const sol = choleskySolveHermitian(Rre, Rim, as.re, as.im, N);
    const [dr, di] = inner(as.re, as.im, sol.xre, sol.xim, N);
    const dd = dr * dr + di * di;
    const wre = new Float64Array(N), wim = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      wre[n] = (sol.xre[n] * dr + sol.xim[n] * di) / dd;
      wim[n] = (sol.xim[n] * dr - sol.xre[n] * di) / dd;
    }

    // 静态波束：指向 θs 的均匀/窗加权
    const taper = makeWindow('hamming', N);
    let tsum = 0;
    for (let i = 0; i < N; i++) tsum += taper[i];
    const sre = new Float64Array(N), sim = new Float64Array(N);
    const k0 = 2 * Math.PI * d * Math.sin(st.thS * DEG);
    for (let n = 0; n < N; n++) {
      sre[n] = taper[n] * Math.cos(k0 * n) / tsum;
      sim[n] = -taper[n] * Math.sin(k0 * n) / tsum;
    }

    // 方向图
    const M = 361;
    const thetas = new Float32Array(M);
    const dbAd = new Float32Array(M), dbSt = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      const th = -90 + i * 0.5;
      thetas[i] = th;
      const s = Math.sin(th * DEG);
      let ar = 0, aim = 0, sr = 0, sim2 = 0;
      for (let n = 0; n < N; n++) {
        const ph = 2 * Math.PI * d * n * s;
        const c = Math.cos(ph), sn = Math.sin(ph);
        // conj(w) * a(θ)
        ar += wre[n] * c + wim[n] * sn;
        aim += wre[n] * sn - wim[n] * c;
        sr += sre[n] * c + sim[n] * sn;
        sim2 += sre[n] * sn - sim[n] * c;
      }
      dbAd[i] = 20 * Math.log10(Math.max(Math.hypot(ar, aim), 1e-9));
      dbSt[i] = 20 * Math.log10(Math.max(Math.hypot(sr, sim2), 1e-9));
    }

    // SINR
    const sinrOf = (wr, wi) => {
      const [gs1, gs2] = inner(wr, wi, as.re, as.im, N);
      const [gi1, gi2] = inner(wr, wi, ai.re, ai.im, N);
      let nw = 0;
      for (let n = 0; n < N; n++) nw += wr[n] * wr[n] + wi[n] * wi[n];
      const den = pi * (gi1 * gi1 + gi2 * gi2) + sigmaN * nw;
      return 10 * Math.log10((ps * (gs1 * gs1 + gs2 * gs2)) / Math.max(den, 1e-30));
    };
    const sinrSt = sinrOf(sre, sim);
    const sinrAd = sinrOf(wre, wim);

    // 干扰方向处的自适应响应
    let nr = 0, ni = 0;
    const sI = Math.sin(st.thI * DEG);
    for (let n = 0; n < N; n++) {
      const ph = 2 * Math.PI * d * n * sI;
      const c = Math.cos(ph), sn = Math.sin(ph);
      nr += wre[n] * c + wim[n] * sn;
      ni += wre[n] * sn - wim[n] * c;
    }
    const nullDb = 20 * Math.log10(Math.max(Math.hypot(nr, ni), 1e-9));

    return { thetas, dbAd, dbSt, sinrSt, sinrAd, nullDb, N };
  }

  // ---------- 绘制 ----------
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

  function draw(res) {
    const { ctx, w, h } = fit(canvas);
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

    // 网格
    ctx.lineWidth = 1;
    for (let db = -10; db >= -DB_RANGE; db -= 10) {
      const rr = R * (1 + db / DB_RANGE);
      ctx.beginPath();
      ctx.arc(cx, cy, rr, Math.PI, 2 * Math.PI);
      ctx.strokeStyle = db === -10 ? '#2a4067' : '#182a46';
      ctx.stroke();
      ctx.fillStyle = '#4b6488';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const la = -Math.PI / 4;
      ctx.fillText(db + 'dB', cx + rr * Math.sin(la) - 3, cy - rr * Math.cos(la) - 3);
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R, Math.PI, 2 * Math.PI);
    ctx.strokeStyle = '#2a4067';
    ctx.stroke();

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

    const { thetas, dbAd, dbSt } = res;
    const toXY = (th, db) => {
      const r = R * (1 + Math.max(db, -DB_RANGE) / DB_RANGE);
      const rad = (th * Math.PI) / 180;
      return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
    };

    const strokeCurve = (dbs, color, width, dash) => {
      ctx.beginPath();
      for (let i = 0; i < thetas.length; i++) {
        const [x, y] = toXY(thetas[i], dbs[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.stroke();
      ctx.setLineDash([]);
    };

    // 静态对比（紫色虚线）
    strokeCurve(dbSt, 'rgba(167,139,250,0.75)', 1.4, [5, 4]);

    // 当前曲线
    if (st.mvdr) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let i = 0; i < thetas.length; i++) {
        const [x, y] = toXY(thetas[i], dbAd[i]);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      g.addColorStop(0, 'rgba(79,209,255,0.03)');
      g.addColorStop(0.7, 'rgba(79,209,255,0.10)');
      g.addColorStop(1, 'rgba(255,214,102,0.30)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.shadowColor = '#2ea8ff';
      ctx.shadowBlur = 10;
      strokeCurve(dbAd, '#57d7ff', 1.8);
      ctx.restore();
    } else {
      strokeCurve(dbSt, '#57d7ff', 1.8);
    }

    // 标记：信号（绿） / 干扰（红）
    const mark = (deg, color, label) => {
      const rad = deg * DEG;
      const x = cx + R * Math.sin(rad), y = cy - R * Math.cos(rad);
      ctx.beginPath();
      ctx.moveTo(cx + (R + 2) * Math.sin(rad), cy - (R + 2) * Math.cos(rad));
      ctx.lineTo(cx + (R - 14) * Math.sin(rad), cy - (R - 14) * Math.cos(rad));
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx + (R + 30) * Math.sin(rad), cy - (R + 30) * Math.cos(rad));
    };
    mark(st.thS, '#6ee7a8', '信号 ' + st.thS + '°');
    mark(st.thI, '#ff6b7a', '干扰 ' + st.thI + '°');
  }

  function update() {
    elN.textContent = st.N;
    elS.textContent = st.thS + '°';
    elI.textContent = st.thI + '°';
    elSnr.textContent = st.snr + ' dB';
    elInr.textContent = st.inr + ' dB';
    elLoad.textContent = st.loadDb + ' dB';

    const res = compute();
    elSinrSt.textContent = res.sinrSt.toFixed(1) + ' dB';
    elSinrAd.textContent = res.sinrAd.toFixed(1) + ' dB';
    elGain.textContent = (res.sinrAd - res.sinrSt).toFixed(1) + ' dB';
    elNull.textContent = res.nullDb.toFixed(1) + ' dB';
    elNull.classList.toggle('warn', res.nullDb > -10);

    draw(res);
  }

  const bind = (id, key) => $(id).addEventListener('input', (e) => { st[key] = +e.target.value; update(); });
  bind('#l3-n', 'N');
  bind('#l3-s', 'thS');
  bind('#l3-i', 'thI');
  bind('#l3-snr', 'snr');
  bind('#l3-inr', 'inr');
  bind('#l3-load', 'loadDb');
  $('#l3-mvdr').addEventListener('change', (e) => { st.mvdr = e.target.checked; update(); });

  new ResizeObserver(() => update()).observe(root);
  update();
  return { update };
}
