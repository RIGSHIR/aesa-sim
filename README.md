# AESA 有源相控阵雷达可视化仿真

浏览器里实时算方向图的相控阵雷达演示（单页 HTML，双击 `dist/index.html` 即开）。
默认页「APG-81 性能」，另有 L1 线阵 / L2 面阵 3D / L3 自适应 / L4 PPI / L5 脉冲多普勒。

## 在线

https://rigshir.github.io/aesa-sim/ （`docs/` 为构建产物副本）

## 本地运行

- 直接双击 `dist/index.html`
- 或：`python -m http.server 8080 --directory dist` → http://localhost:8080/
- 开发：`npm install && npm run dev`（源码在 `src/`）

## 构建

`npm run build` → `dist/index.html`（vite + vite-plugin-singlefile）

## 目录

- `src/core/` — windows.js（加权窗）、array.js（ULA 方向图 / HPBW / SLL）、linalg.js（Hermitian Cholesky）
- `src/scenes/` — l1…l5、apg（APG-81 性能页）
- `tests/numeric.mjs` — Node 数值校验（SLL / HPBW）
