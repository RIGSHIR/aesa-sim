// AN/APG-81 性能 · L1 同款极坐标 + 随机敌机 + TWS + 载机姿态 + 数字多波束（DBF）调度
import { makeWindow } from '../core/windows.js';
import { ulaCurve, analyzeCurve } from '../core/array.js';

const DEG = Math.PI / 180;

// 公开参数推算（与机载 AESA 场景一致）
const APG = { nx: 40, ny: 40, d: 0.5, r0: 150, scanMax: 60 };

const TIME_SCALE = 12;    // 屏幕 1 秒 = 仿真 12 秒
const MAX_ENEMIES = 8;
const TRACK_TIMEOUT = 8000;   // 8 秒没再扫到 → 丢航迹
const SCHED_TICK = 0.02;      // 波束调度时隙 20 ms

export function initApg(root) {
  const $ = (s) => root.querySelector(s);
  const cvPolar = $('#apg-polar');
  const cvPolarM = $('#apg-polar-m');
  const cvCmp = $('#apg-cmp');
  const inWin = $('#apg-win'), inAuto = $('#apg-auto'), inChk = $('#apg-enemy-chk');
  const elRange = $('#apg-range'), elLoss = $('#apg-loss');
  const elHpbw = $('#apg-hpbw'), elSll = $('#apg-sll'), elPeak = $('#apg-peak'), elEnemy = $('#apg-enemy');
  const elTws = $('#apg-tws'), elTracks = $('#apg-tracks'), elBeamList = $('#apg-beamlist');
  const elTwsM = $('#apg-tws-m'), elTracksM = $('#apg-tracks-m');
  const cvPitch = $('#apg-pitch');
  const inAlt = $('#apg-alt'), inMach = $('#apg-mach');
  const elPitchVal = $('#apg-pitch-val'), elAltVal = $('#apg-alt-val'), elMachVal = $('#apg-mach-val');
  const elHorizon = $('#apg-horizon'), elCap = $('#apg-cap'), elFd = $('#apg-fd'), elBeam = $('#apg-beam');

  // 41 个离散波束位（-60..+60，步进 3° ≈ 波束宽度）
  const BEAMS = [];
  for (let a = -APG.scanMax; a <= APG.scanMax + 0.01; a += 3) BEAMS.push(a);

  // 数字波束形成：3 个独立波束同时存在（2 搜索 + 1 跟踪）
  const beams = [
    { id: 'B1', kind: 'search', scan: -42, trackId: null, color: '#57d7ff' },
    { id: 'B2', kind: 'search', scan: 27, trackId: null, color: '#c792ea' },
    { id: 'B3', kind: 'track', scan: 0, trackId: null, color: '#ffb74d' },
  ];
  let schedIdx = 0, schedT = 0;

  const st = { scan: 0, win: 'taylor30', auto: false, showEnemy: true, pitch: 0, alt: 10, mach: 0.9 };
  const enemies = [];
  const tracks = [];     // 相控阵 TWS 航迹（T01…）
  const tracksM = [];    // 机械扫描 TWS 航迹（M01…）—— 独立计算
  let enemySeq = 0, trackSeq = 0, trackSeqM = 0;
  let spawnTimer = 1.0;
  let curs = [];          // 每个波束一份 {scan, theta, mag, peak, loss, ...}
  let listT = 0, lastListKey = '', beamListT = 0;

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

  // ---------------- 敌机 ----------------
  function spawnEnemy() {
    if (enemies.length >= MAX_ENEMIES) return;
    // 从 150 km 包络外侧（边缘）飞入：方位随机，航向大致朝内（±35° 偏航）
    const az = (Math.random() * 2 - 1) * 75 * DEG;
    const r = 155 + Math.random() * 10;
    const hdg = az + Math.PI + (Math.random() * 2 - 1) * 35 * DEG;
    const vmax = (0.8 + Math.random() * 0.7) * 0.34;   // 0.8–1.5 M（1 M = 340 m/s → km/s）
    const vmin = 0.8 * 0.34;                           // 转弯减速下限 0.8 M
    enemies.push({
      id: 'E' + (++enemySeq),
      x: r * Math.sin(az), y: r * Math.cos(az),
      hdg, spd: vmax, vmax, vmin,
      turning: false, omega: 0, turnSign: 1, loadN: 3,
      timer: 8 + Math.random() * 25,
      turnLeft: 0,
      trail: [], trailT: 0,
      wasIn: false, tr: null,
    });
  }

  function stepEnemies(dt) {
    const dts = dt * TIME_SCALE;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];

      if (e.turning) {
        // 机动转弯：过载限制 ω = g·√(n²−1)/v（2–5 G）
        const v = Math.max(e.spd * 1000, 100);
        const omega = e.turnSign * (9.8 * Math.sqrt(e.loadN * e.loadN - 1)) / v;
        const da = omega * dts;
        e.hdg += da;
        e.turnLeft -= Math.abs(da);
        if (e.turnLeft <= 0) {
          e.turning = false; e.omega = 0;
          e.timer = 12 + Math.random() * 30;
        }
      } else {
        e.timer -= dts;
        if (e.timer <= 0) {
          e.turning = true;
          e.turnSign = Math.random() < 0.5 ? -1 : 1;
          e.loadN = 2 + Math.random() * 3;     // 2–5 G
          e.turnLeft = (15 + Math.random() * 95) * DEG;
        }
      }

      // 速度：转弯减速 → 0.8 M，直飞加速 → 该机 vmax
      const vTarget = e.turning ? e.vmin : e.vmax;
      const acc = e.turning ? 0.02 : 0.008;    // km/s²
      if (e.spd < vTarget) e.spd = Math.min(vTarget, e.spd + acc * dts);
      else e.spd = Math.max(vTarget, e.spd - acc * dts);

      e.x += Math.sin(e.hdg) * e.spd * dts;
      e.y += Math.cos(e.hdg) * e.spd * dts;

      e.trailT += dts;
      if (e.trailT > 8) {
        e.trailT = 0;
        e.trail.push([e.x, e.y]);
        if (e.trail.length > 26) e.trail.shift();
      }

      const r = Math.hypot(e.x, e.y);
      const az = Math.atan2(e.x, e.y) / DEG;
      if (r > 200 || Math.abs(az) > 100) enemies.splice(i, 1);
    }
  }

  // 多波束：任一束的探测包络覆盖到就算可见（机扫侧传自己的单束 list）
  function isDetectedBy(list, e) {
    if (!list.length) return false;
    const az = Math.atan2(e.x, e.y) / DEG;
    if (Math.abs(az) > 90) return false;
    const r = Math.hypot(e.x, e.y);
    const i = Math.round((az + 90) / 0.5);
    for (const c of list) {
      if (i < 0 || i >= c.mag.length) continue;
      const lim = Math.min(APG.r0 * c.loss * (c.mag[i] / c.peak), c.cap);
      if (r <= lim) return true;
    }
    return false;
  }
  function isDetected(e) { return isDetectedBy(curs, e); }

  // ---------------- TWS 航迹（相控阵 / 机械 各算各的） ----------------
  function onPlot(e, ts, side) {
    const isMech = side === 'mech';
    const key = isMech ? 'trM' : 'tr';
    const arr = isMech ? tracksM : tracks;
    let tr = e[key];
    if (!tr) {
      tr = {
        id: (isMech ? 'M' : 'T') + String(isMech ? ++trackSeqM : ++trackSeq).padStart(2, '0'),
        e, hits: 1, last: ts,
        px: e.x, py: e.y, vx: 0, vy: 0,
        hot: true,
      };
      e[key] = tr;
      arr.push(tr);
    } else {
      const dtS = (ts - tr.last) / 1000;
      if (dtS > 0.05) {
        tr.vx = (e.x - tr.px) / dtS;
        tr.vy = (e.y - tr.py) / dtS;
      }
      tr.px = e.x; tr.py = e.y;
      tr.hits++;
      tr.last = ts;
    }
  }

  // 一套独立的 TWS 流程：检测 → 点迹 → 航迹 → 超时
  function twsPass(list, ts, side) {
    const arr = side === 'mech' ? tracksM : tracks;
    const wasKey = side === 'mech' ? 'wasInM' : 'wasIn';
    const lastKey = side === 'mech' ? 'lastPlotM' : 'lastPlot';
    const trKey = side === 'mech' ? 'trM' : 'tr';

    for (const e of enemies) {
      const det = isDetectedBy(list, e);
      if (det && (!e[wasKey] || ts - (e[lastKey] || 0) > 1000)) {
        onPlot(e, ts, side);
        e[lastKey] = ts;
      }
      e[wasKey] = det;
    }
    for (const tr of arr) tr.hot = tr.e[wasKey];

    for (let i = arr.length - 1; i >= 0; i--) {
      if (ts - arr[i].last > TRACK_TIMEOUT) {
        arr[i].e[trKey] = null;
        arr.splice(i, 1);
      }
    }
  }

  function detectPlots(ts, mechList) {
    twsPass(curs, ts, 'aesa');
    twsPass(mechList, ts, 'mech');
  }

  // ---------------- AESA 调度：每个时隙换一个波束的指向 ----------------
  function randomBeamScan() {
    return BEAMS[Math.floor(Math.random() * BEAMS.length)];
  }

  function scheduleNext() {
    schedIdx = (schedIdx + 1) % beams.length;
    const b = beams[schedIdx];
    if (b.kind === 'track') {
      const conf = tracks.filter((t) => t.hits >= 2);
      if (conf.length) {
        const tr = conf[Math.floor(Math.random() * conf.length)];
        const az = Math.atan2(tr.px, tr.py) / DEG;
        b.scan = Math.max(-APG.scanMax, Math.min(APG.scanMax, Math.round(az)));
        b.trackId = tr.id;
      } else {
        b.scan = randomBeamScan();
        b.trackId = null;
      }
    } else {
      b.scan = randomBeamScan();
    }
  }

  // ---------------- 更新 ----------------
  function update(ts) {
    const taper = makeWindow(st.win, APG.nx);

    // ---- 载机姿态 → 雷达地平线 / 波束限制 ----
    const Rh = 4.12 * Math.sqrt(st.alt * 1000);          // km，4/3 地球
    let Rcap = Rh, capKind = 'hor';
    if (st.pitch < 0) {
      const Rg = st.alt / Math.tan(-st.pitch * DEG);      // 波束打地距离
      if (Rg < Rcap) { Rcap = Rg; capKind = 'gnd'; }
    }

    // ---- 各波束的方向图 ----
    const list = st.auto ? beams : [{ scan: st.scan, kind: 'manual', id: 'B0', color: '#57d7ff', trackId: null }];
    curs = list.map((b) => {
      const curve = ulaCurve(APG.nx, APG.d, b.scan, taper);
      const info = analyzeCurve(curve, b.scan);
      const loss = Math.sqrt(Math.max(0, Math.cos(b.scan * DEG)));
      return {
        scan: b.scan, theta: curve.theta, mag: curve.mag,
        peak: info.peak, hpbw: info.hpbw, sll: info.sll, peakTheta: info.peakTheta,
        loss, cap: Rcap, capKind,
        color: b.color, id: b.id, kind: b.kind, trackId: b.trackId,
      };
    });
    // ---- 机械扫描侧：整面机械旋转 ----
    // 不套用相控阵的 AF(θ−θs) 与 √cosθ：整面旋转 = 波束形状在角度空间刚性平移，
    // 孔径投影不变 → 无扫描损失（loss = 1），波束宽度不随指向展宽
    stepMech(ts);
    const base0 = ulaCurve(APG.nx, APG.d, 0, taper);
    const mcurve = mechCurve(base0, mechAng);
    const minfo = analyzeCurve(mcurve, mechAng);
    const mechCurs = [{
      scan: mechAng, theta: mcurve.theta, mag: mcurve.mag,
      peak: minfo.peak, hpbw: minfo.hpbw, sll: minfo.sll, peakTheta: minfo.peakTheta,
      loss: 1, cap: Rcap, capKind,
      color: '#93a7c4', id: 'M', kind: 'mech',
    }];

    const main = st.auto ? curs[schedIdx] : curs[0];
    const gainLossDb = -10 * Math.log10(Math.max(Math.cos(main.scan * DEG), 1e-6));

    const vMs = st.mach * 340;
    const fdKhz = (2 * vMs) / 0.03 / 1000;
    elAltVal.textContent = st.alt.toFixed(1) + ' km';
    elMachVal.textContent = st.mach.toFixed(2) + ' M · ' + Math.round(vMs) + ' m/s';
    elPitchVal.textContent = (st.pitch >= 0 ? '+' : '') + st.pitch.toFixed(1) + '°';
    elHorizon.textContent = Rh >= 1000 ? '> 1000 km' : Rh.toFixed(0) + ' km';
    elCap.textContent = Rcap >= APG.r0 ? '不受限' : ((capKind === 'gnd' ? '地面 ' : '地平线 ') + Rcap.toFixed(0) + ' km');
    elCap.classList.toggle('warn', Rcap < APG.r0);
    elFd.textContent = fdKhz.toFixed(1) + ' kHz';
    elBeam.textContent = st.auto ? (beams.length + ' 束 · 时隙 ' + Math.round(SCHED_TICK * 1000) + ' ms') : '扫描关闭（静止单束）';
    drawPitch(cvPitch);

    elRange.textContent = Math.min(APG.r0 * main.loss, Rcap).toFixed(0) + ' km';
    elLoss.textContent = gainLossDb.toFixed(2) + ' dB';
    elHpbw.textContent = main.hpbw.toFixed(2) + '°';
    elSll.textContent = isFinite(main.sll) ? main.sll.toFixed(1) + ' dB' : '—';
    elPeak.textContent = main.peakTheta.toFixed(1) + '°';

    detectPlots(ts, mechCurs);

    let det = 0;
    for (const e of enemies) if (isDetected(e)) det++;
    elEnemy.textContent = st.showEnemy ? (det + ' / ' + enemies.length) : '—';
    const conf = tracks.filter((t) => t.hits >= 2).length;
    elTws.textContent = conf + ' / ' + tracks.length;
    const confM = tracksM.filter((t) => t.hits >= 2).length;
    elTwsM.textContent = confM + ' / ' + tracksM.length;

    drawPolar(cvPolar, ts, curs, true);
    drawPolar(cvPolarM, ts, mechCurs, false);
    drawCompare(ts);
  }

  function trackListHtml(arr) {
    let html = '';
    for (const tr of arr) {
      const r = Math.hypot(tr.px, tr.py);
      const az = Math.atan2(tr.px, tr.py) / DEG;
      const spd = tr.hits >= 2 ? Math.hypot(tr.vx, tr.vy) * 1000 / TIME_SCALE : 0;
      html += '<div class="tgt"><span class="tid">' + tr.id + '</span>' +
        '<span>' + r.toFixed(0) + ' km</span>' +
        '<span>' + (az >= 0 ? '+' : '') + az.toFixed(0) + '°</span>' +
        '<span class="snr">' + (tr.hits >= 2 ? spd.toFixed(0) + ' m/s' : '新') + '</span></div>';
    }
    if (!html) html = '<div class="tgt"><span>—</span></div>';
    return html;
  }

  function renderTrackList() {
    elTracks.innerHTML = trackListHtml(tracks);
    elTracksM.innerHTML = trackListHtml(tracksM);
  }

  function renderBeamList() {
    if (!st.auto) {
      elBeamList.innerHTML = '<div class="tgt"><span>扫描关闭 · 静止单束</span></div>';
      return;
    }
    let html = '';
    beams.forEach((b, i) => {
      html += '<div class="tgt"><span class="tid" style="color:' + b.color + '">' + b.id + '</span>' +
        '<span>' + (b.kind === 'track' ? '跟踪' : '搜索') + '</span>' +
        '<span>' + (b.scan >= 0 ? '+' : '') + b.scan.toFixed(0) + '°</span>' +
        '<span class="snr">' + (b.trackId || '') + '</span></div>';
    });
    elBeamList.innerHTML = html;
  }

  // ---------------- 绘制 ----------------
  function drawPolar(cv, ts, list, isMain) {
    const { ctx, w, h } = fit(cv);
    ctx.clearRect(0, 0, w, h);

    // 左上角标题
    ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isMain ? '#57d7ff' : '#93a7c4';
    ctx.fillText(isMain ? '相控阵 · 电子扫描' : '机械扫描 · 整面旋转（无扫描损失）', 12, 16);

    const cx = w * 0.5;
    const R = Math.min(w * 0.44, h * 0.86);
    const cy = h * 0.5 + R * 0.5;

    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    bg.addColorStop(0, '#0b1730');
    bg.addColorStop(1, '#050912');
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.arc(cx, cy, R, Math.PI, 2 * Math.PI);
    ctx.closePath();
    ctx.fillStyle = bg;
    ctx.fill();

    // 距离环
    ctx.lineWidth = 1;
    for (let k = 1; k <= 5; k++) {
      const rr = (R * k) / 5;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, Math.PI, 2 * Math.PI);
      ctx.strokeStyle = k === 5 ? '#2a4067' : '#182a46';
      ctx.stroke();
      ctx.fillStyle = '#4b6488';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      const la = -Math.PI / 4;
      ctx.textAlign = 'right';
      ctx.fillText(Math.round((APG.r0 * k) / 5) + 'km', cx + rr * Math.sin(la) - 3, cy - rr * Math.cos(la) - 3);
    }

    // 角度射线
    for (let a = -90; a <= 90; a += 30) {
      const rad = a * DEG;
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

    // ±60° 扫描极限
    for (const a of [-APG.scanMax, APG.scanMax]) {
      const rad = a * DEG;
      const sx = Math.sin(rad), sy = -Math.cos(rad);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * sx, cy + R * sy);
      ctx.strokeStyle = 'rgba(255,170,80,0.45)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,170,80,0.75)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('扫描极限', cx + (R * 0.62) * sx + 26 * Math.sign(a), cy - (R * 0.62) * Math.cos(rad) + 14);
    }

    const capR = list.length ? list[0].cap : Infinity;

    // 地平线 / 地面限制弧
    if (capR < APG.r0) {
      const rr = (R * capR) / APG.r0;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, Math.PI, 2 * Math.PI);
      ctx.strokeStyle = 'rgba(255,120,90,0.6)';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,150,110,0.9)';
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const rad2 = -50 * DEG;
      ctx.fillText((list[0].capKind === 'gnd' ? '地面 ' : '地平线 ') + capR.toFixed(0) + 'km',
        cx + rr * Math.sin(rad2), cy - rr * Math.cos(rad2));
    }

    // ---- 各波束曲线 ----
    for (let k = 0; k < list.length; k++) {
      const cs = list[k];
      const active = (isMain && st.auto) ? (k === schedIdx) : true;
      const pts = [];
      for (let i = 0; i < cs.theta.length; i++) {
        const rel = Math.min(cs.loss * (cs.mag[i] / cs.peak), capR / APG.r0);
        const rr = R * rel;
        const rad = cs.theta[i] * DEG;
        pts.push([cx + rr * Math.sin(rad), cy - rr * Math.cos(rad)]);
      }

      ctx.globalAlpha = active ? 1 : 0.42;

      if (list.length === 1) {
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
      }

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.strokeStyle = cs.color;
      ctx.lineWidth = list.length === 1 ? 1.8 : (active ? 2.0 : 1.2);
      if (list.length === 1) { ctx.shadowColor = '#2ea8ff'; ctx.shadowBlur = 12; }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // 主瓣顶点
      const pk = cs.peakTheta * DEG;
      const pr = R * Math.min(cs.loss, capR / APG.r0);
      const px = cx + pr * Math.sin(pk), py = cy - pr * Math.cos(pk);
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, 2 * Math.PI);
      ctx.fillStyle = cs.color;
      ctx.fill();
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = cs.color;
      ctx.fillText((isMain && st.auto) ? cs.id : ((APG.r0 * cs.loss).toFixed(0) + ' km'), px, py - 14);

      if (isMain && st.auto && active) {
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, 2 * Math.PI);
        ctx.strokeStyle = cs.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
    }

    // ---- 敌机 / TWS 航迹 ----
    if (st.showEnemy) {
      for (const tr of (isMain ? tracks : tracksM)) {
        const age = Math.max(0, (ts - tr.last) / 1000);
        const ex0 = tr.px + tr.vx * age;
        const ey0 = tr.py + tr.vy * age;
        const az = Math.atan2(ex0, ey0) / DEG;
        const r = Math.hypot(ex0, ey0);
        if (Math.abs(az) > 90 || r > APG.r0 || r < 1) continue;
        const rad = az * DEG;
        const rr = (r / APG.r0) * R;
        const sx = cx + rr * Math.sin(rad), sy = cy - rr * Math.cos(rad);
        const hot = tr.hot;
        const col = hot ? '#ff9f4a' : '#ffd666';

        if (hot) {
          const gg = ctx.createRadialGradient(sx, sy, 0, sx, sy, 15);
          gg.addColorStop(0, 'rgba(255,190,120,0.5)');
          gg.addColorStop(1, 'rgba(255,150,60,0)');
          ctx.beginPath();
          ctx.arc(sx, sy, 15, 0, 2 * Math.PI);
          ctx.fillStyle = gg;
          ctx.fill();
        }

        if (tr.hits >= 2) {
          const spd = Math.hypot(tr.vx, tr.vy);
          const vlen = Math.min(34, 6 + spd * 4);
          const va = Math.atan2(tr.vx, tr.vy);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + vlen * Math.sin(va), sy - vlen * Math.cos(va));
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }

        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sx - 6, sy - 6, 12, 12);

        ctx.fillStyle = col;
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tr.id, sx + 10, sy - 10);
      }

      for (const e of enemies) {
        if (e[isMain ? 'tr' : 'trM']) continue;
        const az = Math.atan2(e.x, e.y) / DEG;
        const r = Math.hypot(e.x, e.y);
        if (Math.abs(az) > 90 || r > APG.r0) continue;

        if (e.trail.length > 1) {
          ctx.beginPath();
          let started = false;
          for (const tp of e.trail) {
            const trr = Math.hypot(tp[0], tp[1]);
            const taz = Math.atan2(tp[0], tp[1]) / DEG;
            if (trr > APG.r0 || Math.abs(taz) > 90) { started = false; continue; }
            const tx = cx + (trr / APG.r0) * R * Math.sin(taz * DEG);
            const ty = cy - (trr / APG.r0) * R * Math.cos(taz * DEG);
            if (!started) { ctx.moveTo(tx, ty); started = true; } else ctx.lineTo(tx, ty);
          }
          ctx.strokeStyle = 'rgba(120,150,190,0.20)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        const rad = az * DEG;
        const rr = (r / APG.r0) * R;
        const ex = cx + rr * Math.sin(rad), ey = cy - rr * Math.cos(rad);
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(e.hdg);
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(-4.5, 5);
        ctx.lineTo(0, 2.5);
        ctx.lineTo(4.5, 5);
        ctx.closePath();
        ctx.fillStyle = 'rgba(130,150,180,0.55)';
        ctx.fill();
        ctx.restore();
      }
    }
  }

  let mechAng = -APG.scanMax, mechDir = 1, mechLast = 0;
  const MECH_RATE = 70;   // 机械天线转速 °/s（AN/APG-63 公开值：70°/s，视场 120°）
  // 机械扫描的正常方式：天线整阵匀速扇形扫掠 ±60° 来回（与 AESA 共用同一个扫描开关）
  function stepMech(ts) {
    const dt = mechLast ? Math.min(0.1, (ts - mechLast) / 1000) : 0.016;
    mechLast = ts;
    if (!st.auto) return;
    mechAng += mechDir * MECH_RATE * dt;
    if (mechAng >= APG.scanMax) { mechAng = APG.scanMax; mechDir = -1; }
    else if (mechAng <= -APG.scanMax) { mechAng = -APG.scanMax; mechDir = 1; }
  }

  // 机械天线整面旋转：波束图形在角度空间刚性平移（不展宽、无 √cos 扫描损失）
  function mechCurve(base, ang) {
    const n = base.theta.length;
    const mag = new Float32Array(n);
    const shift = ang / 0.5;   // 采样步长 0.5°
    for (let i = 0; i < n; i++) {
      const j = i - shift;
      if (j < 0 || j > n - 1) { mag[i] = 0; continue; }
      const j0 = Math.floor(j);
      const f = j - j0;
      const j1 = Math.min(n - 1, j0 + 1);
      mag[i] = base.mag[j0] * (1 - f) + base.mag[j1] * f;
    }
    return { theta: base.theta, mag };
  }

  // 相控阵 vs 机械扫描 对比
  function drawCompare(ts) {
    const { ctx, w, h } = fit(cvCmp);
    ctx.clearRect(0, 0, w, h);

    const gap = 10;
    const pw = (w - gap) / 2;
    // 跟随主图实际的扫描/调度状态（关 = 静止 0°；开 = 当前被调度的波束）
    const th = st.auto ? beams[schedIdx].scan : st.scan;
    const s = Math.sin(th * DEG);

    for (let side = 0; side < 2; side++) {
      const ox = side ? pw + gap : 0;
      const isAesa = side === 0;
      const ang = isAesa ? th : mechAng;
      const sn = Math.sin(ang * DEG);

      ctx.strokeStyle = isAesa ? 'rgba(87,215,255,0.35)' : 'rgba(140,160,190,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(ox + 0.5, 0.5, pw - 1, h - 1);

      // 标题 + 当前角度
      ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = isAesa ? '#57d7ff' : '#93a7c4';
      ctx.fillText(isAesa ? '相控阵 · 电子扫描' : '机械扫描', ox + 10, 14);
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#5e7a9e';
      ctx.fillText('θ ' + (ang >= 0 ? '+' : '') + ang.toFixed(1) + '°', ox + pw - 10, 14);

      // 一维阵：40 个阵元
      const n = 40;
      const xa = ox + 14, xb = ox + pw - 14;
      const step = (xb - xa) / (n - 1);
      const ey = 46;

      for (let i = 0; i < n; i++) {
        const x = xa + i * step;
        const ph = isAesa ? -Math.PI * i * s : 0;
        ctx.beginPath();
        ctx.arc(x, ey, 2.4, 0, 2 * Math.PI);
        ctx.fillStyle = isAesa
          ? 'hsl(' + ((((ph * 180) / Math.PI) % 360 + 540) % 360).toFixed(0) + ',85%,62%)'
          : '#8fa8c8';
        ctx.fill();
      }

      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#4b6488';
      ctx.fillText(isAesa ? ('Δφ = ' + (-180 * s).toFixed(1) + '° / 阵元') : 'Δφ = 0°（整阵同相）', ox + 10, ey + 16);

      const top = ey + 26;

      if (isAesa) {
        // 相位：连续 cosφ / sinφ 曲线
        const cyMid = top + (h - top - 14) / 2;
        const amp = Math.min(38, (h - top - 18) / 2);

        ctx.beginPath();
        ctx.moveTo(xa, cyMid);
        ctx.lineTo(xb, cyMid);
        ctx.strokeStyle = 'rgba(60,90,130,0.35)';
        ctx.stroke();

        const drawCurve = (fn, color) => {
          ctx.beginPath();
          for (let p = 0; p <= 220; p++) {
            const t = p / 220;
            const x = xa + (xb - xa) * t;
            const idx = t * (n - 1);
            const ph = -Math.PI * idx * s;
            const y = cyMid - amp * fn(ph);
            if (p === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.stroke();
        };
        drawCurve(Math.cos, '#57d7ff');
        drawCurve(Math.sin, '#ffb74d');

        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = '#57d7ff';
        ctx.fillText('— cos φ', ox + 10, h - 10);
        ctx.fillStyle = '#ffb74d';
        ctx.fillText('— sin φ', ox + 64, h - 10);
      } else {
        // 机械：天线整体物理旋转（转速受限）
        const mx = ox + pw / 2;
        const my = h - 22;
        const L = Math.max(30, h - top - 52);

        ctx.beginPath();
        ctx.arc(mx, my, L + 8, (-90 - 60) * DEG, (-90 + 60) * DEG);
        ctx.strokeStyle = '#22385c';
        ctx.lineWidth = 1;
        ctx.stroke();
        for (let a = -60; a <= 60; a += 30) {
          const rad = (a - 90) * DEG;
          ctx.beginPath();
          ctx.moveTo(mx + (L + 8) * Math.cos(rad), my + (L + 8) * Math.sin(rad));
          ctx.lineTo(mx + (L + 2) * Math.cos(rad), my + (L + 2) * Math.sin(rad));
          ctx.strokeStyle = '#2a4067';
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(mx, my - L - 14);
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(120,150,190,0.35)';
        ctx.stroke();
        ctx.setLineDash([]);

        const ar = (mechAng - 90) * DEG;
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(mx + L * Math.cos(ar), my + L * Math.sin(ar));
        ctx.strokeStyle = '#93a7c4';
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(mx + L * Math.cos(ar), my + L * Math.sin(ar), 3.5, 0, 2 * Math.PI);
        ctx.fillStyle = '#93a7c4';
        ctx.fill();

        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#4b6488';
        ctx.fillText('整阵旋转 · 匀速扇形扫掠 ' + MECH_RATE + '°/s', mx, h - 8);
        ctx.fillStyle = '#93a7c4';
        ctx.fillText(mechDir > 0 ? '→ 向右扫' : '← 向左扫', mx, my - L - 16);
      }
    }
  }

  // 俯仰旋钮：可旋转的飞机侧视图
  function drawPitch(cv) {
    const { ctx, w, h } = fit(cv);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h * 0.58;
    const R = w * 0.4;

    ctx.beginPath();
    ctx.arc(cx, cy, R, -30 * DEG, 30 * DEG);
    ctx.strokeStyle = '#22385c';
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let a = -30; a <= 30; a += 10) {
      const rad = a * DEG;
      ctx.beginPath();
      ctx.moveTo(cx + R * Math.cos(rad), cy - R * Math.sin(rad));
      ctx.lineTo(cx + (R - 6) * Math.cos(rad), cy - (R - 6) * Math.sin(rad));
      ctx.strokeStyle = '#2a4067';
      ctx.stroke();
    }
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillStyle = '#4b6488';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const a of [-30, 0, 30]) {
      const rad = a * DEG;
      ctx.fillText(a + '°', cx + (R + 10) * Math.cos(rad), cy - (R + 10) * Math.sin(rad));
    }

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + R + 16, cy);
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(120,150,190,0.45)';
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-st.pitch * DEG);
    const s = R / 62;
    ctx.scale(s, s);

    ctx.beginPath();
    ctx.moveTo(28, 0);
    ctx.lineTo(12, -3.5);
    ctx.lineTo(-16, -4);
    ctx.lineTo(-24, -3.2);
    ctx.lineTo(-26, 0);
    ctx.lineTo(-24, 3.2);
    ctx.lineTo(-16, 4);
    ctx.lineTo(12, 3.5);
    ctx.closePath();
    ctx.fillStyle = '#a9c9ea';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(7, -3);
    ctx.lineTo(-5, -15);
    ctx.lineTo(-1, -3);
    ctx.closePath();
    ctx.fillStyle = '#6f96bd';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-17, -3.5);
    ctx.lineTo(-25, -14);
    ctx.lineTo(-20, -3.5);
    ctx.closePath();
    ctx.fillStyle = '#6f96bd';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(15, -3.2);
    ctx.quadraticCurveTo(10, -8, 3, -4);
    ctx.closePath();
    ctx.fillStyle = '#57d7ff';
    ctx.fill();

    ctx.restore();
  }

  // ---- 事件 ----
  inWin.addEventListener('change', () => { st.win = inWin.value; });
  inAuto.addEventListener('change', () => {
    st.auto = inAuto.checked;   // 同时控制 AESA 调度与机械扫掠
  });
  inAlt.addEventListener('input', () => { st.alt = +inAlt.value; });
  inMach.addEventListener('input', () => { st.mach = +inMach.value; });

  let pitchDrag = false;
  const setPitchFromEvent = (e) => {
    const r = cvPitch.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height * 0.58);
    const a = Math.atan2(-dy, dx) / DEG;
    st.pitch = Math.max(-30, Math.min(30, Math.round(a * 2) / 2));
  };
  cvPitch.addEventListener('pointerdown', (e) => {
    pitchDrag = true;
    try { cvPitch.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events have no active pointer */ }
    setPitchFromEvent(e);
  });
  cvPitch.addEventListener('pointermove', (e) => { if (pitchDrag) setPitchFromEvent(e); });
  cvPitch.addEventListener('pointerup', () => { pitchDrag = false; });
  cvPitch.addEventListener('pointercancel', () => { pitchDrag = false; });

  inChk.addEventListener('change', () => {
    st.showEnemy = inChk.checked;
    if (!st.showEnemy) {
      enemies.length = 0;
      tracks.length = 0;
      tracksM.length = 0;
      lastListKey = '';
    } else spawnTimer = 0.5;
  });

  let last = 0, actFlag = true, rafId = 0;
  function loop(ts) {
    if (!actFlag) { rafId = 0; return; }
    const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0;
    last = ts;

    if (st.auto) {
      // AESA 调度：每 20 ms 时隙给下一个波束换一个指向（随机搜索位 / 跟踪航迹）
      schedT += dt;
      let guard = 0;
      while (schedT >= SCHED_TICK && guard++ < 8) {
        schedT -= SCHED_TICK;
        scheduleNext();
      }
    } else {
      schedT = 0;
    }

    if (st.showEnemy) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnEnemy();
        spawnTimer = 2.5 + Math.random() * 4;
      }
      stepEnemies(dt);
    }

    update(ts);

    listT += dt;
    if (listT > 0.25) {
      listT = 0;
      const key = tracks.concat(tracksM).map((t) => t.id + t.hits + Math.round(t.px) + Math.round(t.py)).join(',');
      if (key !== lastListKey) { lastListKey = key; renderTrackList(); }
    }

    beamListT += dt;
    if (beamListT > 0.12) { beamListT = 0; renderBeamList(); }

    rafId = requestAnimationFrame(loop);
  }
  function setAct(v) {
    if (v === actFlag) return;
    actFlag = v;
    if (v) { last = 0; if (!rafId) rafId = requestAnimationFrame(loop); }
    else { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  }

  new ResizeObserver(() => {}).observe(root);
  update(performance.now());
  rafId = requestAnimationFrame(loop);
  return { update, setAct };
}
