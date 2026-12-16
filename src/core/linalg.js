// 复数线性代数：Hermitian 正定矩阵 Cholesky 求解 R x = b

export function choleskySolveHermitian(Rre, Rim, bre, bim, n) {
  const Lre = new Float64Array(n * n);
  const Lim = new Float64Array(n * n);

  for (let j = 0; j < n; j++) {
    let d = Rre[j * n + j];
    for (let k = 0; k < j; k++) {
      const a = Lre[j * n + k], b = Lim[j * n + k];
      d -= a * a + b * b;
    }
    const ljj = Math.sqrt(Math.max(d, 1e-30));
    Lre[j * n + j] = ljj;
    for (let i = j + 1; i < n; i++) {
      let sr = Rre[i * n + j], si = Rim[i * n + j];
      for (let k = 0; k < j; k++) {
        const ar = Lre[i * n + k], ai = Lim[i * n + k];
        const br = Lre[j * n + k], bi = Lim[j * n + k];
        // (ar + j ai) * (br - j bi)
        sr -= ar * br + ai * bi;
        si -= ai * br - ar * bi;
      }
      Lre[i * n + j] = sr / ljj;
      Lim[i * n + j] = si / ljj;
    }
  }

  // forward: L y = b
  const yre = new Float64Array(n), yim = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sr = bre[i], si = bim[i];
    for (let k = 0; k < i; k++) {
      const ar = Lre[i * n + k], ai = Lim[i * n + k];
      sr -= ar * yre[k] - ai * yim[k];
      si -= ar * yim[k] + ai * yre[k];
    }
    const d = Lre[i * n + i];
    yre[i] = sr / d;
    yim[i] = si / d;
  }

  // backward: L^H x = y
  const xre = new Float64Array(n), xim = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sr = yre[i], si = yim[i];
    for (let k = i + 1; k < n; k++) {
      const ar = Lre[k * n + i], ai = -Lim[k * n + i];
      sr -= ar * xre[k] - ai * xim[k];
      si -= ar * xim[k] + ai * xre[k];
    }
    const d = Lre[i * n + i];
    xre[i] = sr / d;
    xim[i] = si / d;
  }

  return { xre, xim };
}
