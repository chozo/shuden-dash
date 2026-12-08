// OGP 画像（public/ogp.png、1200×630）を作る：npm run ogp
// 1) 実際のゲーム（index.html?debug）を自動操縦で進め、街・コンコース・ホームの3場面を縦長で撮る
//    （時間は __game.manual(true) で止めて進めるので、毎回同じ絵になる）
// 2) 3枚を並べ、タイトル・一言・公開URLを重ねた 1200×630 のページを撮る
// 先に npm run build で index.html を作っておくこと。撮った場面は tools/ogp/.cache/ に置く（git 管理外）
const fs = require('fs');
const path = require('path');
const { chromium } = require('../../tests/pw.js');

const ROOT = path.join(__dirname, '../..');
const CACHE = path.join(__dirname, '.cache');
const OUT = path.join(ROOT, 'public/ogp.png');
const URL = 'file://' + path.join(ROOT, 'index.html') + '?debug';
const SLUG = 'shuden-dash';
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

async function scenes(browser) {
  const page = await browser.newPage({ viewport: { width: 405, height: 720 }, deviceScaleFactor: 2 });
  await page.goto(URL);
  await page.waitForFunction(() => window.__game && window.__game.logic, null, { timeout: 60000 });
  await page.evaluate(() => { localStorage.clear(); __game.manual(true); });
  await page.addScriptTag({ content: read('tests/planner.js') });
  await page.addScriptTag({ content: read('tests/autopilot.js') });
  const auto = (opts, until, maxSec) => page.evaluate(([o, u, m]) => __auto(o, new Function('s', 'g', 'return (' + u + ');'), m), [opts, until, maxSec]);
  const shot = async name => { await page.evaluate(() => __game.draw()); const f = path.join(CACHE, name + '.png'); await page.screenshot({ path: f, timeout: 120000 }); return f; };
  await page.click('#startBtn');
  const A = { steer: 'plan', gate: 'good', stairsRate: 7, route: 'stairs' };
  const out = {};
  // 街：キャッチが「お兄さん！一杯どう？」と寄ってくる
  await auto(A, "(() => { const L = __game.logic; const i = L.OBSTACLES.findIndex(o => o.k === 'tout'); return g.obs[i].active && g.obs[i].s - s.s < 6.5; })()", 40);
  out.town = await shot('town');
  // 混雑したコンコース（階段／エスカレーターの分かれ道）
  await auto(A, 's.s >= 552', 40);
  out.concourse = await shot('concourse');
  // ホーム：開いた扉が並ぶ電車の横（最後尾を過ぎたところ）
  const sp = (process.env.OGP_PLATFORM_S || '').trim();
  await auto(A, sp ? `s.s >= ${sp}` : `s.s >= __game.logic.CFG.trainRearS - 4`, 60);
  out.platform = await shot('platform');
  await page.close();
  return out;
}

function compose(sh) {
  // ポップなマンガ風：黄色の集中線・太い縁取り文字・ずらした黒い影・星形バッジ・吹き出し
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const star = n => { const pts = []; for (let i = 0; i < n * 2; i++) { const r = i % 2 ? 38 : 50, a = Math.PI * i / n - Math.PI / 2; pts.push(`${(50 + r * Math.cos(a)).toFixed(1)}% ${(50 + r * Math.sin(a)).toFixed(1)}%`); } return `polygon(${pts.join(',')})`; };
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; overflow: hidden; position: relative; font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif; font-weight: 900;
    background: #ffd84a; }
  .rays { position: absolute; left: -400px; top: -700px; width: 2000px; height: 2000px;
    background: repeating-conic-gradient(from 0deg at 50% 50%, #ffc21a 0deg 7deg, #ffe36e 7deg 14deg); }
  .dots { position: absolute; inset: 0; background: radial-gradient(#ff5d8f 2.6px, transparent 3px) 0 0 / 18px 18px;
    -webkit-mask-image: linear-gradient(115deg, transparent 52%, #000 85%); opacity: 0.55; }
  .ttl { position: absolute; left: 44px; top: 34px; transform: rotate(-5deg); transform-origin: left top; }
  .sub { display: inline-block; background: #ff3d7f; color: #fff; font-size: 32px; padding: 6px 22px 8px; border: 5px solid #111; border-radius: 40px;
    box-shadow: 6px 6px 0 #111; letter-spacing: 0.06em; }
  .big { margin-top: 12px; font-size: 100px; line-height: 1.05; color: #fff; letter-spacing: -0.03em;
    -webkit-text-stroke: 14px #111; paint-order: stroke fill; text-shadow: 9px 9px 0 #e8192c; }
  .big2 { margin-top: 0; margin-left: 40px; font-size: 96px; line-height: 1.05; color: #ff2e4d; letter-spacing: -0.02em;
    -webkit-text-stroke: 14px #111; paint-order: stroke fill; text-shadow: 9px 9px 0 #111; }
  .one { position: absolute; left: 58px; top: 424px; width: 530px; background: #fff; border: 5px solid #111; border-radius: 22px; box-shadow: 8px 8px 0 #111;
    padding: 12px 22px 14px; font-size: 25px; line-height: 1.45; color: #111; transform: rotate(-1.5deg); }
  .one b { color: #e8192c; font-size: 31px; }
  .url { position: absolute; left: 70px; bottom: 22px; background: #111; color: #ffd84a; font-size: 24px; padding: 6px 18px 8px; border-radius: 30px; letter-spacing: 0.02em; }
  .ph { position: absolute; width: 226px; height: 402px; border-radius: 26px; overflow: hidden; border: 7px solid #111; background: #000; box-shadow: 12px 12px 0 #111; }
  .ph img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .p1 { left: 668px; top: 176px; transform: rotate(-9deg); }
  .p2 { left: 818px; top: 82px; transform: rotate(3deg); z-index: 2; width: 240px; height: 428px; }
  .p3 { left: 962px; top: 186px; transform: rotate(10deg); z-index: 3; }
  .burst { position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; z-index: 5; line-height: 1; }
  .burst::before, .burst::after { content: ""; position: absolute; inset: 0; clip-path: ${star(14)}; z-index: -1; }
  .burst::before { background: #111; transform: translate(7px, 7px); }
  .burst::after { background: #ff3d7f; inset: 6px; }
  .burst .n { color: #fff; font-size: 64px; -webkit-text-stroke: 8px #111; paint-order: stroke fill; letter-spacing: -0.04em; }
  .burst .u { color: #fff; font-size: 26px; -webkit-text-stroke: 6px #111; paint-order: stroke fill; margin-top: 2px; }
  .b1 { width: 172px; height: 172px; left: 480px; top: 262px; transform: rotate(-12deg); }
  .b2 { width: 206px; height: 206px; right: 14px; top: 6px; transform: rotate(10deg); }
  .b2::after { background: #2fc4ff; }
  .bub { position: absolute; z-index: 6; left: 770px; bottom: 26px; background: #fff; border: 5px solid #111; border-radius: 40px; box-shadow: 6px 6px 0 #111;
    font-size: 36px; color: #111; padding: 8px 28px 10px; transform: rotate(-3deg); }
  .bub::after { content: ""; position: absolute; left: 60px; top: -30px; border: 16px solid transparent; border-bottom: 22px solid #111; }
</style></head><body>
  <div class="rays"></div><div class="dots"></div>
  <div class="ttl">
    <div class="sub">忘年会、解散！</div>
    <div class="big">終電ダッシュ</div>
    <div class="big2">滑り込め！</div>
  </div>
  <div class="one">酔っ払い・キャッチ・人混みをかわして<br>ホームの奥の<b>終電</b>に飛び乗れ！</div>
  <div class="url">game.chozo.net/${SLUG}/</div>
  <div class="ph p1"><img src="${img(sh.town)}"></div>
  <div class="ph p2"><img src="${img(sh.concourse)}"></div>
  <div class="ph p3"><img src="${img(sh.platform)}"></div>
  <div class="burst b1"><div class="u">発車まで</div><div class="n">97秒</div></div>
  <div class="burst b2"><div class="u">電車まで</div><div class="n" style="font-size:46px">1000m</div></div>
  <div class="bub">間に合え〜っ！！</div>
</body></html>`;
}

(async () => {
  fs.mkdirSync(CACHE, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const sh = process.env.OGP_REUSE ? { town: path.join(CACHE, 'town.png'), concourse: path.join(CACHE, 'concourse.png'), platform: path.join(CACHE, 'platform.png') } : await scenes(browser);
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.setContent(compose(sh));
    await page.screenshot({ path: OUT });
    console.log('wrote ' + path.relative(ROOT, OUT));
  } finally { await browser.close(); }
})();
