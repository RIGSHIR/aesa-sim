// 模拟实战：整屏只有一块 AESA 雷达扫描图（无面板）
import { makeWindow } from '../core/windows.js';
import { ulaCurve, analyzeCurve } from '../core/array.js';

const DEG = Math.PI / 180;
const APG = { nx: 40, d: 0.5, r0: 150, scanMax: 60 };
const TIME_SCALE = 12;
const MAX_ENEMIES = 8;
const TRACK_TIMEOUT = 8000;
const SCHED_TICK = 0.02;
const CARRIER_MACH = 1.0;            // 载机 1 马赫向前（沿 0° 方向）飞行
const CARRIER_SPD = CARRIER_MACH * 0.34;   // km/s

// AIM-120D AMRAAM（战争雷霆数值）
// 弹体 162.4 kg · 战斗部 11.0 kg · 最大 4.4 M · tΔV 891.29 m/s · 燃烧 7.75 s×2 段
// 制导 180 s · 末制导 20 km · 最大射程 185 km · 最大过载 35 G · ARH+IOG+GNSS+DL
const AIM = {
  dv: 891.29,        // m/s
  burnStage: 7.75,   // s ×2 段
  guidTime: 180,     // s
  seekerKm: 20,
  maxRangeKm: 185,
  maxG: 35,
};

export function initCombat(root) {
  const cv = root.querySelector('#combat-scope');

  const BEAMS = [];
  for (let a = -APG.scanMax; a <= APG.scanMax + 0.01; a += 3) BEAMS.push(a);

  const beams = [
    { id: 'B1', kind: 'search', scan: -42, trackId: null, color: '#57d7ff' },
    { id: 'B2', kind: 'search', scan: 27, trackId: null, color: '#c792ea' },
    { id: 'B3', kind: 'track', scan: 0, trackId: null, color: '#ffb74d' },
  ];
  let schedIdx = 0, schedT = 0;

  const enemies = [];
  const tracks = [];
  let enemySeq = 0, trackSeq = 0;
  let spawnTimer = 1.0;
  let curs = [];
  const missiles = [];
  const blasts = [];

  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  // ---------------- 敌机 ----------------
  function spawnEnemy() {
    if (enemies.length >= MAX_ENEMIES) return;
    const az = (Math.random() * 2 - 1) * 75 * DEG;
    const r = 155 + Math.random() * 10;
    const hdg = az + Math.PI + (Math.random() * 2 - 1) * 35 * DEG;
    const vmax = (0.8 + Math.random() * 0.7) * 0.34;   // 0.8–1.5 M
    const vmin = 0.8 * 0.34;
    enemies.push({
      id: 'E' + (++enemySeq),
      x: r * Math.sin(az), y: r * Math.cos(az),
      hdg, spd: vmax, vmax, vmin,
      turning: false, turnSign: 1, loadN: 3,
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
        const v = Math.max(e.spd * 1000, 100);
        const omega = e.turnSign * (9.8 * Math.sqrt(e.loadN * e.loadN - 1)) / v;
        const da = omega * dts;
        e.hdg += da;
        e.turnLeft -= Math.abs(da);
        if (e.turnLeft <= 0) {
          e.turning = false;
          e.timer = 12 + Math.random() * 30;
        }
      } else {
        e.timer -= dts;
        if (e.timer <= 0) {
          e.turning = true;
          e.turnSign = Math.random() < 0.5 ? -1 : 1;
          e.loadN = 2 + Math.random() * 3;
          e.turnLeft = (15 + Math.random() * 95) * DEG;
        }
      }

      const vTarget = e.turning ? e.vmin : e.vmax;
      const acc = e.turning ? 0.02 : 0.008;
      if (e.spd < vTarget) e.spd = Math.min(vTarget, e.spd + acc * dts);
      else e.spd = Math.max(vTarget, e.spd - acc * dts);

      e.x += Math.sin(e.hdg) * e.spd * dts;
      e.y += Math.cos(e.hdg) * e.spd * dts;
      e.y -= CARRIER_SPD * dts;         // 载机 1M 前进 → 雷达系里所有目标向后漂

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

  // ---------------- AIM-120D ----------------
  function fireMissile(tr) {
    const e = tr.e;
    missiles.push({
      x: 0, y: 0,
      hdg: Math.atan2(e.x, e.y),   // 机头方向指向目标
      spd: 0.02,
      target: tr,
      stage: 0, burnT: 0, age: 0,
      trail: [], trailT: 0,
    });
  }

  function killEnemy(e, ts) {
    e.dead = true;
    const i = enemies.indexOf(e);
    if (i >= 0) enemies.splice(i, 1);
    if (e.tr) {
      const j = tracks.indexOf(e.tr);
      if (j >= 0) tracks.splice(j, 1);
      e.tr = null;
    }
    blasts.push({ x: e.x, y: e.y, t: ts });
  }

  function stepMissiles(dts) {
    for (let i = missiles.length - 1; i >= 0; i--) {
      const m = missiles[i];
      m.age += dts;

      // 两段助推：总 Δv = 891.29 m/s → 相对速度上限 ~0.89 km/s；之后滑行减速
      if (m.stage < 2) {
        m.spd += (AIM.dv / 1000) / (AIM.burnStage * 2) * dts;
        m.burnT += dts;
        if (m.burnT >= AIM.burnStage) { m.burnT = 0; m.stage++; }
      } else {
        m.spd = Math.max(0.15, m.spd - 0.002 * dts);
      }

      const te = m.target ? m.target.e : null;
      if (!te || te.dead) { missiles.splice(i, 1); continue; }

      // 制导：前置追踪 + 35 G 过载限制
      const dx = te.x - m.x, dy = te.y - m.y;
      const dist = Math.hypot(dx, dy);
      const tgo = dist / Math.max(m.spd, 0.3);
      const pvx = Math.sin(te.hdg) * te.spd;
      const pvy = Math.cos(te.hdg) * te.spd - CARRIER_SPD;
      const lx = te.x + pvx * tgo - m.x;
      const ly = te.y + pvy * tgo - m.y;
      const des = Math.atan2(lx, ly);
      let diff = des - m.hdg;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      const omMax = (AIM.maxG * 9.8) / Math.max(m.spd * 1000, 100);
      m.hdg += Math.max(-omMax * dts, Math.min(omMax * dts, diff));

      m.x += Math.sin(m.hdg) * m.spd * dts;
      m.y += Math.cos(m.hdg) * m.spd * dts;

      m.trailT += dts;
      if (m.trailT > 4) {
        m.trailT = 0;
        m.trail.push([m.x, m.y]);
        if (m.trail.length > 40) m.trail.shift();
      }

      // 命中
      if (Math.hypot(te.x - m.x, te.y - m.y) < 0.5) {
        killEnemy(te, last);
        missiles.splice(i, 1);
        continue;
      }

      // 制导时间 / 出界
      if (m.age > AIM.guidTime || Math.hypot(m.x, m.y) > 260) missiles.splice(i, 1);
    }
  }

  // ---------------- 探测 / TWS ----------------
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

  function onPlot(e, ts) {
    let tr = e.tr;
    if (!tr) {
      tr = {
        id: 'T' + String(++trackSeq).padStart(2, '0'),
        e, hits: 1, last: ts,
        px: e.x, py: e.y, vx: 0, vy: 0,
        hot: true,
      };
      e.tr = tr;
      tracks.push(tr);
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

  function detectPlots(ts) {
    for (const e of enemies) {
      const det = isDetectedBy(curs, e);
      if (det && (!e.wasIn || ts - (e.lastPlot || 0) > 1000)) {
        onPlot(e, ts);
        e.lastPlot = ts;
      }
      e.wasIn = det;
    }
    for (const tr of tracks) tr.hot = tr.e.wasIn;

    for (let i = tracks.length - 1; i >= 0; i--) {
      if (ts - tracks[i].last > TRACK_TIMEOUT) {
        tracks[i].e.tr = null;
        tracks.splice(i, 1);
      }
    }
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
        b.scan = BEAMS[Math.floor(Math.random() * BEAMS.length)];
        b.trackId = null;
      }
    } else {
      b.scan = BEAMS[Math.floor(Math.random() * BEAMS.length)];
    }
  }

  // ---------------- 绘制 ----------------
  function drawPolar(ts) {
    const { ctx, w, h } = fit(cv);
    ctx.clearRect(0, 0, w, h);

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
    }

    // 波束
    for (let k = 0; k < curs.length; k++) {
      const cs = curs[k];
      const active = k === schedIdx;
      const pts = [];
      for (let i = 0; i < cs.theta.length; i++) {
        const rr = R * Math.min(cs.loss * (cs.mag[i] / cs.peak), 1);
        const rad = cs.theta[i] * DEG;
        pts.push([cx + rr * Math.sin(rad), cy - rr * Math.cos(rad)]);
      }
      ctx.globalAlpha = active ? 1 : 0.42;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.strokeStyle = cs.color;
      ctx.lineWidth = active ? 2.0 : 1.2;
      ctx.stroke();

      const pk = cs.peakTheta * DEG;
      const pr = R * cs.loss;
      const px = cx + pr * Math.sin(pk), py = cy - pr * Math.cos(pk);
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, 2 * Math.PI);
      ctx.fillStyle = cs.color;
      ctx.fill();
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = cs.color;
      ctx.fillText(cs.id, px, py - 14);
      if (active) {
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, 2 * Math.PI);
        ctx.strokeStyle = cs.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // TWS 航迹
    for (const tr of tracks) {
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

    // 未成航迹的敌机
    for (const e of enemies) {
      if (e.tr) continue;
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

    // 导弹
    for (const m of missiles) {
      const az = Math.atan2(m.x, m.y) / DEG;
      const r = Math.hypot(m.x, m.y);
      if (Math.abs(az) > 90 || r > APG.r0) continue;
      if (m.trail.length > 1) {
        ctx.beginPath();
        let st = false;
        for (const tp of m.trail) {
          const trr = Math.hypot(tp[0], tp[1]);
          const taz = Math.atan2(tp[0], tp[1]) / DEG;
          if (trr > APG.r0 || Math.abs(taz) > 90) { st = false; continue; }
          const tx = cx + (trr / APG.r0) * R * Math.sin(taz * DEG);
          const ty = cy - (trr / APG.r0) * R * Math.cos(taz * DEG);
          if (!st) { ctx.moveTo(tx, ty); st = true; } else ctx.lineTo(tx, ty);
        }
        ctx.strokeStyle = 'rgba(255,90,70,0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      const rr = (r / APG.r0) * R;
      const sx = cx + rr * Math.sin(az * DEG), sy = cy - rr * Math.cos(az * DEG);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(m.hdg);
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(-2.5, 4);
      ctx.lineTo(0, 1.5);
      ctx.lineTo(2.5, 4);
      ctx.closePath();
      ctx.fillStyle = '#ff5252';
      ctx.fill();
      ctx.restore();
    }

    // 爆炸
    for (let i = blasts.length - 1; i >= 0; i--) {
      const b = blasts[i];
      const age = Math.max(0, (ts - b.t) / 1000);
      if (age > 1.5) { blasts.splice(i, 1); continue; }
      const az = Math.atan2(b.x, b.y) / DEG;
      const r = Math.hypot(b.x, b.y);
      if (Math.abs(az) > 90 || r > APG.r0) continue;
      const rr = (r / APG.r0) * R;
      const sx = cx + rr * Math.sin(az * DEG), sy = cy - rr * Math.cos(az * DEG);
      const k = age / 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 4 + 24 * k, 0, 2 * Math.PI);
      ctx.strokeStyle = 'rgba(255,170,90,' + (1 - k).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sx, sy, 2.5, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(255,240,200,' + (1 - k).toFixed(3) + ')';
      ctx.fill();
    }

    // HUD
    ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#57d7ff';
    ctx.fillText('AESA · 模拟实战 · 载机 1.0 M ↑', 14, 18);

    const conf = tracks.filter((t) => t.hits >= 2).length;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#5e7a9e';
    ctx.fillText('TWS ' + conf + ' / ' + tracks.length + ' · 目标 ' + enemies.length, w - 14, 18);

    ctx.textAlign = 'left';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#4b6488';
    ctx.fillText('点击 TWS 航迹 → 发射 AIM-120D（在飞 ' + missiles.length + '）', 14, h - 14);
  }

  // 点击航迹发射
  cv.addEventListener('pointerdown', (ev) => {
    const rect = cv.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    const w = rect.width, h = rect.height;
    const cx = w * 0.5, R = Math.min(w * 0.44, h * 0.86), cy = h * 0.5 + R * 0.5;
    const now = last || performance.now();
    let best = null, bd = 1e9;
    for (const tr of tracks) {
      if (tr.hits < 2) continue;
      const age = Math.max(0, (now - tr.last) / 1000);
      const ex0 = tr.px + tr.vx * age, ey0 = tr.py + tr.vy * age;
      const az = Math.atan2(ex0, ey0) / DEG;
      const r = Math.hypot(ex0, ey0);
      if (Math.abs(az) > 90 || r > APG.r0) continue;
      const rr = (r / APG.r0) * R;
      const sx = cx + rr * Math.sin(az * DEG), sy = cy - rr * Math.cos(az * DEG);
      const d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = tr; }
    }
    if (best && bd <= 30) fireMissile(best);
  });

  // ---------------- 更新 & 循环 ----------------
  const taper = makeWindow('taylor30', APG.nx);

  function update(ts) {
    curs = beams.map((b) => {
      const curve = ulaCurve(APG.nx, APG.d, b.scan, taper);
      const info = analyzeCurve(curve, b.scan);
      const loss = Math.sqrt(Math.max(0, Math.cos(b.scan * DEG)));
      return {
        scan: b.scan, theta: curve.theta, mag: curve.mag,
        peak: info.peak, hpbw: info.hpbw, sll: info.sll, peakTheta: info.peakTheta,
        loss, cap: Infinity,
        color: b.color, id: b.id, kind: b.kind, trackId: b.trackId,
      };
    });

    detectPlots(ts);
    drawPolar(ts);
  }

  let last = 0, actFlag = true, rafId = 0;
  function loop(ts) {
    if (!actFlag) { rafId = 0; return; }
    const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0;
    last = ts;

    schedT += dt;
    let guard = 0;
    while (schedT >= SCHED_TICK && guard++ < 8) {
      schedT -= SCHED_TICK;
      scheduleNext();
    }

    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnEnemy();
      spawnTimer = 2.5 + Math.random() * 4;
    }
    stepEnemies(dt);
    stepMissiles(dt * TIME_SCALE);

    update(ts);
    rafId = requestAnimationFrame(loop);
  }

  function setAct(v) {
    if (v === actFlag) return;
    actFlag = v;
    if (v) { last = 0; if (!rafId) rafId = requestAnimationFrame(loop); }
    else { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  }

  new ResizeObserver(() => { update(performance.now()); }).observe(root);
  update(performance.now());
  rafId = requestAnimationFrame(loop);
  return { setAct };
}
