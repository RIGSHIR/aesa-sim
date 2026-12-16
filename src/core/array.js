// 线阵（ULA）阵列因子与方向图分析
export const DEG = Math.PI / 180;

// 阵列因子幅度（未归一化）
// thetaDeg: 观察方向（相对法线）
// 相位约定: w_n = taper_n * exp(-j 2pi d n sin(theta0))，AF(theta) = sum w_n exp(j 2pi d n sin theta)
export function ulaField(N, dLambda, scanDeg, taper, thetaDeg) {
  const kd = 2 * Math.PI * dLambda;
  const ds = Math.sin(thetaDeg * DEG) - Math.sin(scanDeg * DEG);
  let re = 0, im = 0;
  for (let n = 0; n < N; n++) {
    const ph = kd * n * ds;
    re += taper[n] * Math.cos(ph);
    im += taper[n] * Math.sin(ph);
  }
  return Math.hypot(re, im);
}

export function ulaCurve(N, dLambda, scanDeg, taper, { step = 0.5, span = 90 } = {}) {
  const npts = Math.round((2 * span) / step) + 1;
  const theta = new Float32Array(npts);
  const mag = new Float32Array(npts);
  let sum = 0;
  for (let i = 0; i < N; i++) sum += taper[i];
  for (let i = 0; i < npts; i++) {
    const t = -span + i * step;
    theta[i] = t;
    mag[i] = ulaField(N, dLambda, scanDeg, taper, t) / sum;
  }
  return { theta, mag, step };
}

// HPBW / SLL / 主瓣方向
export function analyzeCurve(c, hintDeg) {
  const { theta, mag } = c;
  const n = mag.length;
  let ip = 0;
  if (Number.isFinite(hintDeg)) {
    // 选离期望指向最近的局部极大值（避免栅瓣抢走"主瓣"）
    let best = -1, bd = Infinity;
    for (let i = 1; i < n - 1; i++) {
      if (mag[i] >= mag[i - 1] && mag[i] >= mag[i + 1]) {
        const dd = Math.abs(theta[i] - hintDeg);
        if (dd < bd) { bd = dd; best = i; }
      }
    }
    ip = best >= 0 ? best : 0;
  } else {
    for (let i = 1; i < n; i++) if (mag[i] > mag[ip]) ip = i;
  }
  const peak = mag[ip];

  const half = peak * Math.SQRT1_2;
  let l = ip, r = ip;
  while (l > 0 && mag[l] > half) l--;
  while (r < n - 1 && mag[r] > half) r++;
  const tl = edgeCross(theta, mag, l, l + 1, half);
  const tr = edgeCross(theta, mag, r - 1, r, half);
  const hpbw = Math.max(0, tr - tl);

  let sll = -Infinity;
  // 主瓣半宽 = hpbw/2，guard 取这个值才不会把第一旁瓣漏掉
  const guard = Math.max(hpbw * 0.5, 0.25);
  for (let i = 1; i < n - 1; i++) {
    if (Math.abs(theta[i] - theta[ip]) < guard) continue;
    if (mag[i] > mag[i - 1] && mag[i] >= mag[i + 1]) {
      const db = 20 * Math.log10(Math.max(mag[i], 1e-12) / peak);
      if (db > sll) sll = db;
    }
  }
  return { ip, peak, hpbw, sll, peakTheta: theta[ip] };
}

function edgeCross(theta, mag, i0, i1, level) {
  const m0 = mag[i0], m1 = mag[i1];
  if (m0 === m1) return theta[i0];
  const f = Math.min(1, Math.max(0, (level - m0) / (m1 - m0)));
  return theta[i0] + (theta[i1] - theta[i0]) * f;
}

// 栅瓣：sin(theta_g) = sin(theta0) +- m * lambda / d，落在 [-1,1] 内即可见
export function gratingAngles(dLambda, scanDeg) {
  const s0 = Math.sin(scanDeg * DEG);
  const out = [];
  for (let m = 1; m <= 4; m++) {
    for (const sgn of [1, -1]) {
      const s = s0 + sgn * m / dLambda;
      if (Math.abs(s) <= 1) out.push(Math.asin(s) / DEG);
    }
  }
  return out.sort((a, b) => a - b);
}
