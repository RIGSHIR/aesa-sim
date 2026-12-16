// 幅度加权窗（返回长度 N 的 Float64Array，未归一化）

export function makeWindow(type, N) {
  const w = new Float64Array(N);
  if (type === 'uniform' || N < 2) { w.fill(1); return w; }
  const M = N - 1;
  if (type === 'hann') {
    for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M);
    return w;
  }
  if (type === 'hamming') {
    for (let i = 0; i < N; i++) w[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / M);
    return w;
  }
  if (type === 'blackman') {
    for (let i = 0; i < N; i++) {
      const x = (2 * Math.PI * i) / M;
      w[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
    }
    return w;
  }
  if (type === 'taylor30') return taylorWindow(N, 30, 4);
  if (type === 'taylor40') return taylorWindow(N, 40, 5);
  w.fill(1);
  return w;
}

// Taylor 窗（等副瓣）
export function taylorWindow(N, sllDb = 30, nbar = 4) {
  const R = Math.pow(10, sllDb / 20);
  const A = Math.acosh(R) / Math.PI;
  const sig2 = (nbar * nbar) / (A * A + (nbar - 0.5) ** 2);
  const F = new Float64Array(nbar);
  for (let m = 1; m < nbar; m++) {
    let num = 1, den = 1;
    for (let n = 1; n < nbar; n++) {
      num *= 1 - (m * m) / (sig2 * (A * A + (n - 0.5) ** 2));
      if (n !== m) den *= 1 - (m * m) / (n * n);
    }
    F[m] = ((m % 2 === 1 ? 1 : -1) / 2) * (num / den);
  }
  const w = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const x = (i - (N - 1) / 2) / N;
    let s = 1;
    for (let m = 1; m < nbar; m++) s += 2 * F[m] * Math.cos(2 * Math.PI * m * x);
    w[i] = s;
  }
  return w;
}
