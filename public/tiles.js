// 原創 SVG 牌面（不使用任何既有遊戲的美術素材）
import { NUM_NAMES, HONOR_NAMES, FLOWER_NAMES, tileName } from './engine.js?v=6';

const W = 40, H = 54;
const C = { ink: '#1f2a44', red: '#c0392b', green: '#1e8449', blue: '#1f5fa8', face: '#fbf8ef', edge: '#d9d2bf', back: '#2f7d6d' };

// 筒子與條子 1–9 的點位（以 40×54 牌面為座標）
const PIPS = {
  1: [[20, 27]],
  2: [[20, 15], [20, 39]],
  3: [[11, 13], [20, 27], [29, 41]],
  4: [[12, 15], [28, 15], [12, 39], [28, 39]],
  5: [[12, 13], [28, 13], [20, 27], [12, 41], [28, 41]],
  6: [[12, 11], [28, 11], [12, 27], [28, 27], [12, 43], [28, 43]],
  7: [[10, 10], [20, 14], [30, 18], [12, 32], [28, 32], [12, 45], [28, 45]],
  8: [[12, 9], [28, 9], [12, 21], [28, 21], [12, 33], [28, 33], [12, 45], [28, 45]],
  9: [[10, 11], [20, 11], [30, 11], [10, 27], [20, 27], [30, 27], [10, 43], [20, 43], [30, 43]],
};

function dot(x, y, r, color) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${color}" stroke-width="2"/>` +
         `<circle cx="${x}" cy="${y}" r="${(r * 0.42).toFixed(1)}" fill="${color}"/>`;
}

function stick(x, y, color, h = 10) {
  return `<rect x="${x - 2.4}" y="${y - h / 2}" width="4.8" height="${h}" rx="2.4" fill="${color}"/>` +
         `<line x1="${x - 2.4}" x2="${x + 2.4}" y1="${y}" y2="${y}" stroke="${C.face}" stroke-width="0.9"/>`;
}

function face(id) {
  if (id >= 34) { // 花：春夏秋冬（1–4，紅）梅蘭竹菊（1–4，藍）
    const k = id - 34, color = k < 4 ? C.red : C.blue;
    return `<text x="7" y="13" font-size="9" font-weight="700" fill="${color}">${(k % 4) + 1}</text>` +
           `<circle cx="20" cy="31" r="12" fill="none" stroke="${color}" stroke-width="1.2" stroke-dasharray="2 2"/>` +
           `<text x="20" y="38" text-anchor="middle" font-size="19" font-weight="800" fill="${color}">${FLOWER_NAMES[k]}</text>`;
  }
  const n = (id % 9) + 1;
  if (id < 9) { // 萬
    return `<text x="20" y="22" text-anchor="middle" font-size="17" font-weight="700" fill="${C.ink}">${NUM_NAMES[n - 1]}</text>` +
           `<text x="20" y="45" text-anchor="middle" font-size="17" font-weight="700" fill="${C.red}">萬</text>`;
  }
  if (id < 18) { // 筒
    if (n === 1) return dot(20, 27, 12, C.blue) + `<circle cx="20" cy="27" r="8" fill="none" stroke="${C.red}" stroke-width="1.5"/>`;
    const r = n <= 4 ? 6.5 : n <= 6 ? 5.6 : 4.6;
    return PIPS[n].map(([x, y], i) => {
      const color = n === 5 && i === 2 ? C.red : (n === 7 && i < 3) ? C.red : (i % 2 ? C.green : C.blue);
      return dot(x, y, r, color);
    }).join('');
  }
  if (id < 27) { // 條
    if (n === 1) return stick(20, 27, C.red, 26) + `<circle cx="20" cy="14" r="3.2" fill="${C.green}"/>`;
    const h = n <= 4 ? 14 : n <= 6 ? 11 : 9;
    return PIPS[n].map(([x, y], i) => stick(x, y, (n === 5 && i === 2) || (n === 7 && i < 3) || (n === 9 && i % 4 === 0) ? C.red : C.green, h)).join('');
  }
  const k = id - 27;
  if (k === 6) return `<rect x="9" y="11" width="22" height="32" rx="3" fill="none" stroke="${C.blue}" stroke-width="2.5"/>`;
  const color = k === 4 ? C.red : k === 5 ? C.green : C.ink;
  return `<text x="20" y="37" text-anchor="middle" font-size="25" font-weight="800" fill="${color}">${HONOR_NAMES[k]}</text>`;
}

const cache = new Map();
export function tileSVG(id) {
  let s = cache.get(id);
  if (!s) {
    if (id < 0) { // 牌背
      s = `<svg viewBox="0 0 ${W} ${H + 4}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="牌背">` +
          `<rect x="0.5" y="3.5" width="${W - 1}" height="${H}" rx="5" fill="${C.face}"/>` +
          `<rect x="0.5" y="0.5" width="${W - 1}" height="${H}" rx="5" fill="${C.back}" stroke="#25665a"/></svg>`;
      cache.set(id, s);
      return s;
    }
    s = `<svg viewBox="0 0 ${W} ${H + 4}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${tileName(id)}">` +
        `<rect x="0.5" y="3.5" width="${W - 1}" height="${H}" rx="5" fill="${C.back}"/>` +
        `<rect x="0.5" y="0.5" width="${W - 1}" height="${H}" rx="5" fill="${C.face}" stroke="${C.edge}"/>` +
        `<g font-family="'Noto Serif TC','Songti TC','PMingLiU',serif">${face(id)}</g></svg>`;
    cache.set(id, s);
  }
  return s;
}

/** 建立牌的 DOM 元素 */
export function tileEl(id, { size = 'md', badge = null, tag = 'span', title = null } = {}) {
  const el = document.createElement(tag);
  el.className = `tile tile-${size}`;
  el.innerHTML = tileSVG(id);
  el.dataset.id = id;
  el.title = title || tileName(id);
  if (badge !== null) {
    const b = document.createElement('i');
    b.className = 'badge';
    b.textContent = badge;
    el.appendChild(b);
  }
  return el;
}
