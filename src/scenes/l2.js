import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeWindow } from '../core/windows.js';
import { analyzeCurve } from '../core/array.js';

const DEG = Math.PI / 180;
const NT = 61;   // θ 0..90°
const NP = 120;  // φ 0..360°
const TBL_N = 2048;   // G(δ) 表, δ ∈ [-2, 2]
const RANGE = 40;     // dB 动态范围

export function initL2(root) {
  const $ = (s) => root.querySelector(s);
  const stage = $('.stage');
  const canvas = $('#l2-view');
  const elNx = $('#l2-nx-val'), elNy = $('#l2-ny-val'), elDx = $('#l2-dx-val'), elDy = $('#l2-dy-val');
  const elTh = $('#l2-th-val'), elPh = $('#l2-ph-val');
  const elCount = $('#l2-count'), elHpbw = $('#l2-hpbw'), elSll = $('#l2-sll'), elPeak = $('#l2-peak');

  const state = { nx: 16, ny: 16, dx: 0.5, dy: 0.5, th0: 30, ph0: 0, win: 'uniform', auto: false };

  // ---------- three 基础 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
  camera.position.set(1.65, 1.30, 2.05);
  camera.lookAt(0, 0.2, 0);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.2, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.9;
  controls.maxDistance = 6;
  controls.rotateSpeed = 0.9;

  // ---------- 几何 ----------
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(NT * NP * 3);
  const colors = new Float32Array(NT * NP * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const uv = new Float32Array(NT * NP * 2);
  const cosT = new Float32Array(NT * NP);
  for (let it = 0; it < NT; it++) {
    const th = (it / (NT - 1)) * (Math.PI / 2);
    const st = Math.sin(th), ct = Math.cos(th);
    for (let ip = 0; ip < NP; ip++) {
      const ph = (ip / NP) * Math.PI * 2;
      const k = it * NP + ip;
      uv[k * 2] = st * Math.cos(ph);
      uv[k * 2 + 1] = st * Math.sin(ph);
      cosT[k] = ct;
    }
  }
  const index = [];
  for (let it = 0; it < NT - 1; it++) {
    for (let ip = 0; ip < NP; ip++) {
      const a = it * NP + ip;
      const b = it * NP + ((ip + 1) % NP);
      const c = (it + 1) * NP + ip;
      const d = (it + 1) * NP + ((ip + 1) % NP);
      index.push(a, c, b, b, c, d);
    }
  }
  geo.setIndex(index);

  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.95,
  }));
  scene.add(mesh);

  // 赤道参考环
  {
    const pts = [];
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
    scene.add(new THREE.Line(ringGeo, new THREE.LineBasicMaterial({ color: 0x1c3050 })));
  }
  // 指向指示线
  const dirGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const dirLine = new THREE.Line(dirGeo, new THREE.LineBasicMaterial({ color: 0xffd666, transparent: true, opacity: 0.85 }));
  scene.add(dirLine);
  // 方向箭头点
  const dotGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]);
  const dot = new THREE.Points(dotGeo, new THREE.PointsMaterial({ color: 0xffd666, size: 0.035, sizeAttenuation: true }));
  scene.add(dot);

  // ---------- 可分离因子表 G(δ) ----------
  const tabX = { key: '', tab: null };
  const tabY = { key: '', tab: null };

  function ensureTable(cache, N, d, win) {
    const key = N + '|' + d.toFixed(4) + '|' + win;
    if (cache.key === key) return;
    const w = makeWindow(win, N);
    let sum = 0;
    for (let i = 0; i < N; i++) sum += w[i];
    const tab = new Float32Array(TBL_N + 1);
    for (let i = 0; i <= TBL_N; i++) {
      const delta = -2 + (4 * i) / TBL_N;
      const kd = 2 * Math.PI * d * delta;
      let re = 0, im = 0;
      for (let m = 0; m < N; m++) {
        re += w[m] * Math.cos(kd * m);
        im += w[m] * Math.sin(kd * m);
      }
      tab[i] = Math.hypot(re, im) / sum;
    }
    cache.tab = tab;
    cache.key = key;
  }

  function lookup(tab, delta) {
    const t = (delta + 2) * 0.25 * TBL_N;
    if (t <= 0) return tab[0];
    if (t >= TBL_N) return tab[TBL_N];
    const i0 = t | 0;
    const f = t - i0;
    return tab[i0] + (tab[i0 + 1] - tab[i0]) * f;
  }

  // 色标 0..1 → RGB
  const STOPS = [
    [0.00, 0.04, 0.07, 0.22],
    [0.30, 0.07, 0.30, 0.62],
    [0.55, 0.16, 0.62, 0.92],
    [0.78, 0.42, 0.92, 0.85],
    [0.92, 0.92, 0.92, 0.50],
    [1.00, 1.00, 0.85, 0.30],
  ];
  function colorAt(t) {
    let i = 0;
    while (i < STOPS.length - 2 && t > STOPS[i + 1][0]) i++;
    const a = STOPS[i], b = STOPS[i + 1];
    const f = (t - a[0]) / (b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  }

  // ---------- 重建 ----------
  function rebuild() {
    const st = state;
    elNx.textContent = st.nx; elNy.textContent = st.ny;
    elDx.textContent = st.dx.toFixed(2); elDy.textContent = st.dy.toFixed(2);
    elTh.textContent = st.th0.toFixed(0) + '°';
    elPh.textContent = st.ph0.toFixed(0) + '°';

    ensureTable(tabX, st.nx, st.dx, st.win);
    ensureTable(tabY, st.ny, st.dy, st.win);

    const th0r = st.th0 * DEG;
    const u0 = Math.sin(th0r) * Math.cos(st.ph0 * DEG);
    const v0 = Math.sin(th0r) * Math.sin(st.ph0 * DEG);

    for (let k = 0; k < NT * NP; k++) {
      const u = uv[k * 2], v = uv[k * 2 + 1];
      const af = lookup(tabX.tab, u - u0) * lookup(tabY.tab, v - v0);
      let db = 20 * Math.log10(Math.max(af, 1e-7));
      if (db < -RANGE) db = -RANGE;
      const tt = (db + RANGE) / RANGE;
      const r = 0.03 + 0.97 * tt;
      positions[k * 3] = r * u;
      positions[k * 3 + 1] = r * cosT[k];
      positions[k * 3 + 2] = r * v;
      const c = colorAt(tt);
      colors[k * 3] = c[0];
      colors[k * 3 + 1] = c[1];
      colors[k * 3 + 2] = c[2];
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.computeBoundingSphere();

    // 指向线
    const dx = u0, dy = Math.cos(th0r), dz = v0;
    const p = dirGeo.attributes.position;
    p.setXYZ(0, 0, 0, 0);
    p.setXYZ(1, dx * 1.06, dy * 1.06, dz * 1.06);
    p.needsUpdate = true;
    const pd = dotGeo.attributes.position;
    pd.setXYZ(0, dx * 1.06, dy * 1.06, dz * 1.06);
    pd.needsUpdate = true;

    // ---- 主平面切面分析（φ = φ0 的大圆） ----
    const n = 361;
    const theta = new Float32Array(n);
    const mag = new Float32Array(n);
    const cph = Math.cos(st.ph0 * DEG), sph = Math.sin(st.ph0 * DEG);
    for (let i = 0; i < n; i++) {
      const t = -90 + i * 0.5;
      theta[i] = t;
      const th = t * DEG;
      const u = Math.sin(th) * cph, v = Math.sin(th) * sph;
      mag[i] = lookup(tabX.tab, u - u0) * lookup(tabY.tab, v - v0);
    }
    const info = analyzeCurve({ theta, mag }, st.th0);
    elCount.textContent = st.nx + ' × ' + st.ny + ' = ' + st.nx * st.ny;
    elHpbw.textContent = info.hpbw.toFixed(2) + '°';
    elSll.textContent = isFinite(info.sll) ? info.sll.toFixed(1) + ' dB' : '—';
    elPeak.textContent = st.th0.toFixed(0) + '° / ' + st.ph0.toFixed(0) + '°';
  }

  // ---------- 事件 ----------
  const bindRange = (id, key, scale) => {
    const el = $(id);
    el.addEventListener('input', () => {
      state[key] = +el.value;
      rebuild();
    });
  };
  bindRange('#l2-nx', 'nx');
  bindRange('#l2-ny', 'ny');
  bindRange('#l2-dx', 'dx');
  bindRange('#l2-dy', 'dy');
  bindRange('#l2-th', 'th0');
  bindRange('#l2-ph', 'ph0');
  $('#l2-win').addEventListener('change', (e) => { state.win = e.target.value; rebuild(); });
  $('#l2-auto').addEventListener('change', (e) => { state.auto = e.target.checked; });

  // ---------- resize ----------
  function resize() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(1, Math.floor(r.width));
    const h = Math.max(1, Math.floor(r.height));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  resize();

  // ---------- 循环（按标签页启停）----------
  let last = performance.now();
  let actFlag = true, rafId = 0;
  function loop(ts) {
    if (!actFlag) { rafId = 0; return; }
    const dt = Math.min(0.05, (ts - last) / 1000);
    last = ts;
    if (state.auto) {
      state.ph0 = (state.ph0 + dt * 70) % 360;
      $('#l2-ph').value = state.ph0;
      rebuild();
    }
    controls.update();
    renderer.render(scene, camera);
    rafId = requestAnimationFrame(loop);
  }
  function setAct(v) {
    if (v === actFlag) return;
    actFlag = v;
    if (v) { last = performance.now(); if (!rafId) rafId = requestAnimationFrame(loop); }
    else { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  }

  rebuild();
  rafId = requestAnimationFrame(loop);
  return { rebuild, setAct };
}
