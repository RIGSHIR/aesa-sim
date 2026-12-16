import './style.css';
import { initL1 } from './scenes/l1.js';
import { initL2 } from './scenes/l2.js';
import { initL3 } from './scenes/l3.js';
import { initL4 } from './scenes/l4.js';
import { initApg } from './scenes/apg.js';
import { initL5 } from './scenes/l5.js';

const tabs = document.querySelectorAll('#tabs button');
tabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    tabs.forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.scene').forEach((s) => {
      s.classList.toggle('hidden', s.id !== 'scene-' + btn.dataset.tab);
    });
    window.dispatchEvent(new Event('resize'));
  });
});

const panelBtn = document.getElementById('panel-btn');
panelBtn.addEventListener('click', () => {
  document.body.classList.toggle('panel-collapsed');
  panelBtn.textContent = document.body.classList.contains('panel-collapsed') ? '⟨' : '⟩';
  window.dispatchEvent(new Event('resize'));
});

window.addEventListener('load', () => {
  initL1(document.getElementById('scene-l1'));
  initL2(document.getElementById('scene-l2'));
  initL3(document.getElementById('scene-l3'));
  initL4(document.getElementById('scene-l4'));
  initApg(document.getElementById('scene-apg'));
  initL5(document.getElementById('scene-l5'));
});
