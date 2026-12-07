// index.html を生成：src/game.html に three.js（node_modules）と src/logic.js・main.js をインライン化する。
// Three.js r18x は ESM のみなので、import/export を外して classic script（window.THREE）に変換する。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const THREE_DIR = path.join(ROOT, 'node_modules/three/build');
const core = fs.readFileSync(path.join(THREE_DIR, 'three.core.js'), 'utf8');
const mod = fs.readFileSync(path.join(THREE_DIR, 'three.module.js'), 'utf8');
const threeVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/three/package.json'), 'utf8')).version;

function names(list) {
  return list.split(',').map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.split(/\s+as\s+/);
    return { local: m[0].trim(), exported: (m[1] || m[0]).trim() };
  });
}

const coreExportRe = /^export\s*\{([^}]*)\};?\s*$/m;
const ce = core.match(coreExportRe);
if (!ce) throw new Error('core export not found');
const coreNames = names(ce[1]);
const coreBody = core.replace(coreExportRe, '');

let modBody = mod;
const imp = modBody.match(/^import\s*\{([^}]*)\}\s*from\s*'\.\/three\.core\.js';?\s*$/m);
if (!imp) throw new Error('module import not found');
const impNames = names(imp[1]);
if (impNames.some(n => n.local !== n.exported)) throw new Error('aliased import not supported');
modBody = modBody.replace(imp[0], 'var { ' + impNames.map(n => n.local).join(', ') + ' } = __core;');
modBody = modBody.replace(/^export\s*\{[^}]*\}\s*from\s*'\.\/three\.core\.js';?\s*$/m, '');
const me = modBody.match(/^export\s*\{([^}]*)\};?\s*$/m);
if (!me) throw new Error('module export not found');
const modNames = names(me[1]);
modBody = modBody.replace(me[0], '');
if (/^\s*(import|export)\s/m.test(coreBody + modBody)) throw new Error('leftover import/export');

const threeScript = [
  `/* three.js ${threeVersion} (MIT License, Copyright 2010-2025 three.js authors) — inlined, converted to classic script */`,
  'var THREE = (function () {',
  'var __core = (function () {', coreBody,
  'return {' + coreNames.map(n => `${n.exported}: ${n.local}`).join(',') + '};',
  '})();',
  '(function () {', modBody,
  modNames.map(n => `__core.${n.exported} = ${n.local};`).join('\n'),
  '})();',
  'return __core;',
  '})();',
].join('\n');

const rd = f => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script');
let html = rd('game.html');
for (const [k, body] of [['/*__THREE__*/', threeScript], ['/*__LOGIC__*/', rd('logic.js')], ['/*__MAIN__*/', rd('main.js')]]) {
  if (html.split(k).length !== 2) throw new Error('placeholder ' + k);
  html = html.replace(k, () => safe(body));
}
// 地雷チェック：リンクタグ（a＋href）は Muse アプリのプレビューが黒画面になる／外部参照は禁止
if (/<a\s+href\s*=/i.test(html)) { console.error('ERROR: link tag found — build aborted'); process.exit(1); }
if (/<script[^>]+src=|<link[^>]+href=|(src|href)\s*=\s*["']https?:|url\(\s*["']?https?:|import\s*\(\s*["']https?:|@font-face/i.test(html)) {
  console.error('ERROR: external reference found — build aborted'); process.exit(1);
}
fs.writeFileSync(path.join(ROOT, 'index.html'), html);
console.log(`built index.html (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB, three ${threeVersion})`);
