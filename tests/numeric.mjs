import { makeWindow } from './src/core/windows.js';
import { ulaCurve, analyzeCurve } from './src/core/array.js';

for (const w of ['uniform', 'hann', 'hamming', 'blackman', 'taylor30', 'taylor40']) {
  const taper = makeWindow(w, 32);
  const c = ulaCurve(32, 0.5, 0, taper);
  const info = analyzeCurve(c);
  console.log(w.padEnd(10), 'HPBW', info.hpbw.toFixed(2).padStart(6), '  SLL', info.sll.toFixed(2).padStart(7));
}
// 扫描角对 HPBW 的影响
const t = makeWindow('uniform', 32);
for (const s of [0, 30, 60]) {
  const c = ulaCurve(32, 0.5, s, t);
  const i = analyzeCurve(c);
  console.log('scan', String(s).padStart(3), 'HPBW', i.hpbw.toFixed(2), 'SLL', i.sll.toFixed(2), 'peak', i.peakTheta.toFixed(1));
}
