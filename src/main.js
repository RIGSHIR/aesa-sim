import './style.css';
import { initL1 } from './scenes/l1.js';
import { initL2 } from './scenes/l2.js';
import { initL3 } from './scenes/l3.js';
import { initL4 } from './scenes/l4.js';
import { initApg } from './scenes/apg.js';
import { initCombat } from './scenes/combat.js';
import { initL5 } from './scenes/l5.js';

const sceneCtrl = {};   // tab -> setAct（带 rAF 循环的模块）

const tabs = document.querySelectorAll('#tabs button');
tabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    tabs.forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.scene').forEach((s) => {
      s.classList.toggle('hidden', s.id !== 'scene-' + btn.dataset.tab);
    });
    for (const k in sceneCtrl) sceneCtrl[k](k === btn.dataset.tab);
    document.body.classList.toggle('no-panel-scene', btn.dataset.tab === 'combat');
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
  sceneCtrl.l1 = initL1(document.getElementById('scene-l1')).setAct;
  sceneCtrl.l2 = initL2(document.getElementById('scene-l2')).setAct;
  initL3(document.getElementById('scene-l3'));
  sceneCtrl.l4 = initL4(document.getElementById('scene-l4')).setAct;
  sceneCtrl.apg = initApg(document.getElementById('scene-apg')).setAct;
  sceneCtrl.combat = initCombat(document.getElementById('scene-combat')).setAct;
  initL5(document.getElementById('scene-l5'));

  // 初始只让当前显示的标签页跑循环
  for (const k in sceneCtrl) {
    sceneCtrl[k](!document.getElementById('scene-' + k).classList.contains('hidden'));
  }
});
