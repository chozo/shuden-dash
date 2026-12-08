// 画面テスト（Playwright）：node tests/screens.js
// index.html を開き、本物と同じ操作関数で 成功経路／失敗経路 を通して shots/ に撮る。
// 時間は __game.manual(true) で止め、tick/step で進める（実時間に頼らない）。
const fs = require('fs');
const path = require('path');
const { chromium } = require('./pw.js');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
for (const f of fs.readdirSync(SHOTS)) if (f.endsWith('.png')) fs.unlinkSync(path.join(SHOTS, f));
// 公開用と同じ dist/shuden-dash/（index.html と favicon.svg・ogp.png が同じフォルダ）を開く。npm run build で作られる
const URL = 'file://' + path.join(ROOT, 'dist/shuden-dash/index.html') + '?debug';
if (!fs.existsSync(path.join(ROOT, 'dist/shuden-dash/index.html')) || fs.readFileSync(path.join(ROOT, 'dist/shuden-dash/index.html'), 'utf8') !== fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')) {
  console.error('dist/shuden-dash/index.html が無いか古い：先に npm run build'); process.exit(1);
}
const planner = fs.readFileSync(path.join(__dirname, 'planner.js'), 'utf8');
const autopilot = fs.readFileSync(path.join(__dirname, 'autopilot.js'), 'utf8');
const L = require('../src/logic.js');
const CFG = L.CFG;

let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.log('FAIL ' + name + (info ? '  ' + JSON.stringify(info) : '')); }
}

async function open(browser, vp) {
  const page = await browser.newPage({ viewport: vp, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) errors.push('external request: ' + r.url()); });
  await page.goto(URL);
  await page.waitForFunction(() => window.__game && window.__game.logic, null, { timeout: 60000 });
  await page.evaluate(() => { localStorage.clear(); __game.manual(true); });
  await page.addScriptTag({ content: planner });
  await page.addScriptTag({ content: autopilot });
  return { page, errors };
}
// 撮影の待ち時間：ヘッドレス（SwiftShader）では1枚に10秒以上かかることがある（ゲーム内の時間は止めたまま撮るので結果は変わらない）
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 120000 });
const st = page => page.evaluate(() => __game.state());
// until は文字列（ブラウザ内で (s, g) => ... として評価）
const auto = (page, opts, until, maxSec) => page.evaluate(([o, u, m]) => __auto(o, u ? new Function('s', 'g', 'return (' + u + ');') : null, m), [opts, until, maxSec]);
const firstOf = k => L.OBSTACLES.findIndex(o => o.k === k);
// v2.3：ホームに上がるフレームまで1フレームずつ（描画あり）進め、判定した瞬間の HUD と判定の秒数を返す
async function arrivePlatform(page, opts, untilClimb) {
  await auto(page, opts, untilClimb, 90);
  return page.evaluate(() => {
    for (let i = 0; i < 600 && __game.raw().crowd == null; i++) __game.step(1 / 60);
    const s = __game.state();
    return { crowd: s.crowd, crowdDisp: s.crowdDisp, hudTime: s.hudTime, popup: document.getElementById('popup').textContent, s: s.s };
  });
}
// 前方 from〜to m に見えている人（v2.3 の追加の人／全部）
const peopleAhead = (page, from, to) => page.evaluate(([a, b]) => {
  const g = __game.raw(), L = __game.logic;
  const vis = g.obs.filter(o => !o.off && !o.hit && L.PEOPLE[o.k] && o.s > g.p.s + a && o.s < g.p.s + b);
  return { all: vis.length, crowd: vis.filter(o => o.crowd).length, trio: vis.filter(o => o.k === 'trio').length };
}, [from, to]);

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const { page, errors } = await open(browser, { width: 405, height: 720 });

  // ---------- タイトル ----------
  await page.evaluate(() => __game.draw());
  await shot(page, '01_title');
  check('タイトル表示', await page.isVisible('#title .btn'));

  // ---------- 成功経路（キャッチに1回捕まる・改札1回失敗・混雑コンコース・階段で降りてくる人をよける・全扉が開いた電車に飛び込む）----------
  await page.click('#startBtn');               // 本物のボタン
  let s = await st(page);
  check(`スタートで play／${CFG.timeLimit}秒`, s.phase === 'play' && s.timeDisp === CFG.timeLimit.toFixed(1), s);
  const A = { steer: 'plan', crashes: 1, crashKind: 'tout', gate: { failFirst: 1 }, stairsRate: 7, route: 'stairs' };
  // 吐いている人（76m・道の右端）
  const iV = firstOf('vomit');
  await auto(page, A, `s.s >= ${L.OBSTACLES[iV].s - 9}`, 30);
  await shot(page, '02_vomit');
  s = await st(page);
  check('街：吐いている人が道の端に見える位置（9m手前）', s.area === '街' && s.stats.collisions === 0, s);
  // 寝転ぶ酔っ払い
  const iS = firstOf('sleeper');
  await auto(page, A, `s.s >= ${L.OBSTACLES[iS].s - 10}`, 30);
  await shot(page, '03_sleeper');
  s = await st(page);
  check('街：寝転ぶ酔っ払い（10m手前）', s.stats.collisions === 0, s);
  // キャッチ（1体目）：寄ってきて捕まる
  const iT = firstOf('tout');
  await auto(page, A, `g.obs[${iT}].active && g.obs[${iT}].s - s.s < 6.5`, 40);
  await shot(page, '04_tout_call');
  const tAp = await page.evaluate(i => { const g = __game.raw(); return { x: g.obs[i].x, s: g.obs[i].s, active: g.obs[i].active }; }, iT);
  check('キャッチ：近づくと声をかけて手前へ出てくる', tAp.active && tAp.s < L.OBSTACLES[iT].s - 0.3, tAp);
  await auto(page, A, "s.sub === 'fall' && s.fallT > 0.5", 10);
  await shot(page, '05_tout_caught');
  s = await st(page);
  check('キャッチに捕まった（足止め・セリフ表示）', s.sub === 'fall' && s.hitKind === 'tout' && (await page.textContent('#popup')).includes('キャッチに捕まった'), s);
  const sFall = s.s;
  await page.evaluate(() => __game.step(1.0));
  s = await st(page);
  check('足止め中は位置が進まない', s.s === sFall, { s: s.s, sFall });
  // キャッチ（2体目）：よけて走るプレイヤーへ横に寄ってくる
  const iT2 = L.OBSTACLES.findIndex((o, j) => o.k === 'tout' && j > iT);
  await auto(page, A, `g.obs[${iT2}].active && g.obs[${iT2}].s - s.s < 5`, 40);
  await shot(page, '05b_tout_approach');
  const t2 = await page.evaluate(i => { const g = __game.raw(); return { x: g.obs[i].x, px: g.p.x, active: g.obs[i].active }; }, iT2);
  check('キャッチ：よけようとするプレイヤーの方へ横に寄ってくる', t2.active && Math.abs(t2.x - L.OBSTACLES[iT2].x) > 0.5 && Math.abs(t2.x - t2.px) < Math.abs(L.OBSTACLES[iT2].x - t2.px), t2);
  // 改札（1回わざと外す）
  await auto(page, A, "s.sub === 'gate' && s.gate.state === 'ready' && s.gate.t > 0.35", 60);
  await shot(page, '06_gate_bar');
  check('改札前で停止しタイミングバーが出る', (await st(page)).sub === 'gate' && await page.isVisible('#gateUI'));
  await auto(page, A, "s.gate.state === 'error' && g.gate.errT > 0.4", 10);
  await shot(page, '07_gate_error');
  s = await st(page);
  check('改札失敗→エラー表示（gateFails=1）', s.gate.state === 'error' && s.stats.gateFails === 1 && (await page.textContent('#gateMsg')).includes('エラー'), s);
  await auto(page, A, "s.gate.state === 'open'", 10);
  await page.evaluate(() => __game.step(0.12));
  await shot(page, '08_gate_ok');
  s = await st(page);
  check('改札成功（ゾーン内タップ）→フラップが開く', s.gate.state === 'open' || s.gate.passed, s);
  // 混雑したコンコース
  await auto(page, A, 's.s >= 552', 20);
  await shot(page, '09_concourse_crowd');
  const crowd = await page.evaluate(() => { const g = __game.raw(); return g.obs.filter(o => o.s > g.p.s && o.s < g.p.s + 45 && __game.logic.PEOPLE[o.k]).length; });
  check('コンコースが混雑（前方45m以内に歩行者8人以上）', crowd >= 8, { crowd });
  await auto(page, A, 's.s >= 598', 20);
  await shot(page, '10_concourse_fork');
  check('分岐の表示（階段／エスカレーター）', await page.isVisible('#forkUI'));
  // 階段：降りてくる人をタップ位置でよける
  await auto(page, A, "s.sub === 'climb' && s.climb.c > 4", 20);
  await shot(page, '11_stairs_down');
  s = await st(page);
  const downVis = s.down.filter(d => !d.hit && d.c > s.climb.c && d.c < 30).length;
  check('階段：上から降りてくる人が見えている（前方に2人以上）', s.sub === 'climb' && s.route === 'stairs' && downVis >= 2, { downVis, c: s.climb.c });
  await auto(page, A, "s.sub === 'climb' && s.climb.c > 15", 20);
  await shot(page, '12_stairs_dodge');
  // v2.3：ホームに上がったフレームで混雑モードを判定（この経路は残り30秒以上で上がる）
  const arrA = await arrivePlatform(page, A, "s.sub === 'climb' && s.climb.c > 29.6");
  check('v2.3：残り30秒以上でホームに上がる→混雑モード ON。判定の秒数＝そのフレームの HUD の数字（30.0 以上）', arrA.crowd === true && arrA.hudTime.startsWith(arrA.crowdDisp) && parseFloat(arrA.crowdDisp) >= 30, arrA);
  check('v2.3：混雑モード ON の表示「ホームだ！ 残りxx.x秒 …でも人が多い！」（判定に使った秒数）', arrA.popup.includes('人が多い') && arrA.popup.includes(arrA.crowdDisp), arrA);
  const atTop = await peopleAhead(page, 0, CFG.crowd.viewAhead);
  check('v2.3：ON になった瞬間、追加の人は視界（130m）の中にいない（目の前に突然出ない）', atTop.crowd === 0, atTop);
  await auto(page, A, "s.sub === 'run' && s.s >= " + (CFG.climbEnd + 2), 20);
  s = await st(page);
  check('階段：タップ位置でよけて降りてくる人に当たらずに上りきる', s.stats.stairHits === 0 && s.stats.collisions === 1, s.stats);
  // ホーム：上がった直後は電車が見えない
  await page.evaluate(() => __game.step(1 / 60));
  await shot(page, '13_platform_top');
  s = await st(page);
  check('ホームに上がった直後：電車は霧の向こう（カメラ→最後尾の距離 > 霧の遠端）', s.area === 'ホーム' && s.trainDist > s.fogFar, { trainDist: s.trainDist, fogFar: s.fogFar });
  // v2.3：混雑モードのホーム。霧の奥から3人組と並ぶ人が見えてくる → 3人の間をすり抜ける
  await auto(page, A, 's.s >= 806', 20);
  await shot(page, '13b_crowd_ahead');
  const pOn = await peopleAhead(page, 0, 60);
  check('v2.3：混雑ホーム：前方60mに3人組（3人）を含む追加の人が見える', pOn.trio >= 3 && pOn.crowd >= 8, pOn);
  await auto(page, A, 's.s >= 821', 10);
  await shot(page, '13c_crowd_trio_close');
  const trioWalk = await page.evaluate(() => { const g = __game.raw(); const o = g.obs.find(o => o.k === 'trio'); return { t0: o.t0, s: o.s, s0: __game.logic.DEFS[o.i].s }; });
  check('v2.3：3人組は同じ方向（奥）へゆっくり歩いている', trioWalk.t0 >= 0 && trioWalk.s > trioWalk.s0, trioWalk);
  await auto(page, A, 's.squeeze', 10);
  await page.evaluate(() => { for (let i = 0; i < 6; i++) __game.step(1 / 60); });
  await shot(page, '13d_crowd_squeeze');
  s = await st(page);
  check('v2.3：3人の間をすり抜け中（減速・「すみません、通ります…！」）・衝突なし', s.squeeze && s.v <= CFG.crowd.squeezeSpeed + 1e-6 && (await page.textContent('#popup')).includes('すみません') && s.stats.collisions === 1, { v: s.v, squeeze: s.squeeze, stats: s.stats });
  await auto(page, A, 's.s >= 928', 20);
  await shot(page, '13e_crowd_trio3');
  await auto(page, A, `s.s >= ${CFG.trainRearS - 95}`, 20);
  await shot(page, '14_platform_train_far');
  // v2.2：1両目＝女性専用車両。正面の大きな表示が走りながら読める距離で撮る（心情表示の前）
  await auto(page, A, `s.s >= ${CFG.ladies.seeS - 12}`, 20);
  await shot(page, '15_platform_ladies_sign');
  s = await st(page);
  check('ホームの奥で電車が見える（霧の手前）・全部の扉が開いている', s.trainDist < s.fogFar * 0.7 && s.doorsOpen.every(v => v === 1), { trainDist: s.trainDist, fogFar: s.fogFar, closed: s.doorsOpen.filter(v => v !== 1).length });
  check('v2.2：1両目の扉＝女性専用車両の扉（980/986/992m）、光る目標の扉＝2両目の最初の扉（1000m）', JSON.stringify(s.ladiesDoorS) === JSON.stringify(CFG.ladies.doors) && s.targetDoorS === CFG.doorS && JSON.stringify(s.doorS.filter(d => d < CFG.doorS)) === JSON.stringify(CFG.ladies.doors), { ladies: s.ladiesDoorS, target: s.targetDoorS });
  check('v2.2：描いた電車の端は女性専用車両の端（976m 付近）', Math.abs(s.trainSpan[0] - CFG.trainRearS) < 0.6, { trainSpan: s.trainSpan });
  await auto(page, A, `s.s >= ${CFG.ladies.seeS + 12}`, 20);
  await shot(page, '15a_ladies_popup1');
  s = await st(page);
  check('v2.2：心情①「女性専用車両…！」が出る・走り続けている', s.phase === 'play' && s.sub === 'run' && (await page.textContent('#popup')).includes('女性専用車両') && await page.evaluate(() => +getComputedStyle(document.getElementById('popup')).opacity > 0.5), { s: s.s });
  await auto(page, A, `s.s >= ${CFG.ladies.doors[1] - 0.5}`, 20);
  await shot(page, '15b_ladies_doors_open');
  s = await st(page);
  check('v2.2：開いた女性専用車両の扉の前を通過中（乗車にならない）・心情②「開いてるのに乗れない…」', s.phase === 'play' && s.doorsOpen.every(v => v === 1) && (await page.textContent('#popup')).includes('乗れない'), { phase: s.phase, s: s.s });
  await auto(page, A, "s.phase === 'board'", 30);
  const boardState = await st(page);
  await page.evaluate(() => { for (let i = 0; i < 18; i++) __game.step(1 / 60); });
  await shot(page, '16_board_dive');
  await page.evaluate(() => { for (let i = 0; i < 30; i++) __game.step(1 / 60); });
  await shot(page, '17_board_inside');
  s = await st(page);
  check('滑り込み：飛び込んで車内に着地するまで扉は開いたまま', s.phase === 'board' && s.doorsOpen.every(v => v === 1), s.doorsOpen.slice(0, 3));
  await page.evaluate(() => { for (let i = 0; i < 48; i++) __game.step(1 / 60); });
  await shot(page, '18_board_doors_close');
  s = await st(page);
  check('滑り込み成功の後、全部の扉が閉まる', s.doorsOpen.every(v => v < 0.05), s.doorsOpen.slice(0, 3));
  await page.evaluate(() => { for (let i = 0; i < 60; i++) __game.step(1 / 60); });
  await shot(page, '19_result_success');
  s = await st(page);
  const winText = await page.textContent('#result');
  check('成功結果：滑り込み成功／タクシー代0円／残り秒数', s.phase === 'result' && s.result.success && winText.includes('滑り込み成功') && winText.includes('0円') && winText.includes(`残り ${boardState.timeDisp} 秒`), { s: s.result, winText });
  check('成功時：HUD の残り時間と結果の秒数が一致', boardState.hudTime.startsWith(boardState.timeDisp), boardState);
  check('ベスト記録を保存（localStorage）', parseFloat(await page.evaluate(() => localStorage.getItem('last-train-dash.best'))) === parseFloat(boardState.timeDisp));
  console.log('     成功経路:', JSON.stringify({ timeLeft: s.result.timeDisp, stats: s.stats }));

  check('v2.3：混雑モード ON でも成功（衝突はキャッチの1回だけ）', s.result.success && s.stats.collisions === 1, s.stats);

  // ---------- v2.3：混雑モード OFF（エスカレーター・上手＝残り30秒未満でホームへ）→ v2.2 と同じホーム → 成功 ----------
  await page.click('#retryBtn');
  await page.evaluate(() => __autoReset());
  const E = { steer: 'plan', gate: 'good', route: 'escalator' };
  const arrE = await arrivePlatform(page, E, "s.sub === 'climb' && s.climb.c > 29.6");
  await shot(page, '30_normal_platform_top');
  check('v2.3：残り30秒未満でホームに上がる→混雑モード OFF。判定の秒数＝HUD の数字（29.9 以下）', arrE.crowd === false && arrE.hudTime.startsWith(arrE.crowdDisp) && parseFloat(arrE.crowdDisp) < 30, arrE);
  check('v2.3：OFF の表示は v2.2 と同じ「ホームだ！ 電車はこの先！」', arrE.popup.includes('電車はこの先') && !arrE.popup.includes('人が多い'), arrE);
  await auto(page, E, 's.s >= 806', 20);
  await shot(page, '31_normal_platform_806');
  const pOff = await peopleAhead(page, 0, 60);
  const p22 = L.OBSTACLES.filter(o => L.PEOPLE[o.k] && o.s > 806 && o.s < 866).length;
  check('v2.3：通常ホーム：追加の人は出ない（前方60mの人数は v2.2 の配置どおり・混雑時より少ない）', pOff.crowd === 0 && pOff.all <= p22 && pOff.all < pOn.all, { pOff, pOn, p22 });
  check('v2.3：通常ホーム：追加の人の3Dモデルは描かれていない', await page.evaluate(() => __game.raw().obs.every(o => !o.crowd || o.off)));
  await auto(page, E, "s.phase === 'result'", 40);
  await page.evaluate(() => __game.draw());
  await shot(page, '32_normal_success');
  s = await st(page);
  check('v2.3：混雑モード OFF でも上手なら成功', s.phase === 'result' && s.result.success && s.stats.collisions === 0, { r: s.result, st: s.stats });
  console.log('     混雑OFF 成功:', JSON.stringify({ arrive: arrE.crowdDisp, timeLeft: s.result.timeDisp }));

  // ---------- 階段で無警戒（よけない）→ 降りてくる人とぶつかる ----------
  await page.click('#retryBtn');
  await page.evaluate(() => __autoReset());
  const U = { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', stairSteer: 'none' };
  await auto(page, U, "s.stats.stairHits >= 1 && s.fallT > 0.6", 90);
  await shot(page, '20_stairs_hit');
  s = await st(page);
  check('階段：よけないと降りてくる人とぶつかって転倒', s.stats.stairHits >= 1 && s.sub === 'fall' && s.hitKind === 'down' && (await page.textContent('#popup')).includes('降りてくる人'), s.stats);

  // ---------- 失敗経路（エスカレーター・改札2回失敗・衝突1）→ ホームで全部の扉が閉まって発車 ----------
  await page.evaluate(() => __game.retry());   // プレイ途中なのでボタンではなく同じ関数で
  await page.evaluate(() => __autoReset());
  s = await st(page);
  check(`リトライで${CFG.timeLimit}秒から`, s.phase === 'play' && s.timeDisp === CFG.timeLimit.toFixed(1) && s.stats.collisions === 0, s);
  check('v2.4：スタートから BGM が鳴り、発車ベル・放送はまだ', s.bgm === true && s.bell === false && s.announceT < 0 && !s.announceShown, { bgm: s.bgm, bell: s.bell });
  const B = { steer: 'plan', crashes: 1, gate: { failFirst: 2 }, route: 'escalator' };
  await auto(page, B, "s.sub === 'climb' && s.climb.jamLeft < 2.5", 90);
  await shot(page, '21_escalator_jam');
  s = await st(page);
  check('エスカレーターで前の人が詰まって停止（対向者なし）', s.route === 'escalator' && s.climb.jamLeft > 0 && s.climb.c === 9 && (await page.textContent('#stairMsg')).includes('詰まって'), s);
  await auto(page, B, 's.timeLeft < 8', 40);
  check('v2.3：失敗経路（改札2回失敗・エスカレーター）は残り30秒未満で上がる→混雑モード OFF', (await st(page)).crowd === false);
  s = await st(page);
  check('v2.4：残り10秒以下でホーム→発車ベルが鳴り、駅の放送の字幕が出る（BGM は鳴ったまま）', s.area === 'ホーム' && s.bell === true && s.announceT >= 0 && s.announceShown && s.bgm === true
    && (await page.textContent('#announce')).includes('駆け込み乗車は、おやめください'), { area: s.area, bell: s.bell, announceT: s.announceT, shown: s.announceShown });
  await shot(page, '22_hurry_platform');
  check('残り10秒未満でHUDが赤（hurry）', await page.evaluate(() => document.getElementById('timeBox').classList.contains('hurry')));
  await auto(page, B, "s.phase === 'depart'", 20);
  await page.evaluate(() => { for (let i = 0; i < 50; i++) __game.step(1 / 60); });
  await shot(page, '23_depart_doors_closed');
  s = await st(page);
  check('ホームで時間切れ→全部の扉が閉まる', s.phase === 'depart' && s.area === 'ホーム' && s.timeDisp === '0.0' && s.doorsOpen.every(v => v === 0), { phase: s.phase, area: s.area, open: s.doorsOpen.filter(v => v > 0).length });
  check('v2.4：扉が閉まった時点ではまだ電車は動かない／BGM・ベルは止まり字幕も消える', s.trainZ === 0 && !s.bgm && !s.bell && !s.announceShown, { trainZ: s.trainZ, bgm: s.bgm, bell: s.bell });
  await page.evaluate(() => { for (let i = 0; i < 90; i++) __game.step(1 / 60); });
  await shot(page, '24_depart_train_leaves');
  s = await st(page);
  check('全扉が閉まった電車が発車して動き出す', s.phase === 'depart' && s.trainZ < -3, { trainZ: s.trainZ });
  check('v2.2：発車は奥へ（プレイヤーから遠ざかる向き。電車の端＝女性専用車両の端が停車位置より奥へ動く）', s.trainSpan[0] > CFG.trainRearS + 3 && s.trainSpan[0] > s.s, { trainSpan: s.trainSpan, s: s.s });
  await page.evaluate(() => { for (let i = 0; i < 100; i++) __game.step(1 / 60); });
  await shot(page, '25_result_fail_platform');
  s = await st(page);
  const loseText = await page.textContent('#result');
  const fare = L.yen(L.taxiFare(s.result.remainM));
  check('失敗結果：タクシー代（残り距離から計算）と残り距離', s.phase === 'result' && !s.result.success && loseText.includes(fare) && loseText.includes(`あと ${s.result.remainM} m`), { r: s.result, loseText });
  console.log('     失敗経路(ホーム):', JSON.stringify({ remainM: s.result.remainM, fare, stats: s.stats }));

  check('v2.2：女性専用車両の区間外の時間切れでは悔しさの一文を出さない', (s.result.atLadies) === (await page.isVisible('#resLadies')), { atLadies: s.result.atLadies });

  // ---------- v2.2：女性専用車両の横で時間切れ（撮影用に残り時間だけ調整：986m 付近で 0 になるよう設定）----------
  await page.click('#retryBtn');
  await page.evaluate(() => __autoReset());
  const Cc = { steer: 'plan', gate: 'good', stairsRate: 7, route: 'stairs' };
  // v2.3：この経路は混雑モード ON。951m 付近のすり抜け（減速）を過ぎてから残り時間を合わせる
  await auto(page, Cc, `s.s >= ${CFG.ladies.seeS + 2}`, 90);
  await page.evaluate(([target, v]) => { const g = __game.raw(); g.timeLeft = Math.max(0.05, (target - g.p.s) / v); }, [CFG.ladies.doors[1], CFG.runSpeed]);
  await auto(page, Cc, "s.phase === 'depart'", 10);
  s = await st(page);
  const sLost = s.s;
  check('v2.2：女性専用車両の横（976–1000m）で時間切れ→乗車にならず発車', s.phase === 'depart' && sLost >= CFG.ladies.lostFrom && sLost < CFG.doorS, { s: sLost });
  await page.evaluate(() => { for (let i = 0; i < 50; i++) __game.step(1 / 60); });
  await shot(page, '25b_depart_ladies');
  s = await st(page);
  check('v2.2：女性専用車両の扉も含めて全部の扉が閉まる・心情表示は「発車しました」に重ならない', s.doorsOpen.every(v => v === 0) && await page.evaluate(() => +getComputedStyle(document.getElementById('popup')).opacity === 0), { open: s.doorsOpen.filter(v => v > 0).length });
  await page.evaluate(() => { for (let i = 0; i < 190; i++) __game.step(1 / 60); });
  await shot(page, '25c_result_fail_ladies');
  s = await st(page);
  const ladText = await page.textContent('#result');
  check('v2.2：結果に「電車には着いたのに…」の一文・タクシー代は従来どおり', s.phase === 'result' && s.result.atLadies && await page.isVisible('#resLadies') && ladText.includes('電車には着いたのに') && ladText.includes(L.yen(L.taxiFare(s.result.remainM))) && ladText.includes(`あと ${s.result.remainM} m`), { r: s.result });
  console.log('     女性専用車両の横で時間切れ:', JSON.stringify({ s: +sLost.toFixed(1), remainM: s.result.remainM, fare: s.result.fare }));

  // ---------- 無操作 → 街で発車 ----------
  const T = CFG.timeLimit;
  await page.click('#retryBtn');
  await page.evaluate(T => { __autoReset(); for (let i = 0; i < (T + 5) * 60; i++) __game.tick(1 / 60); __game.draw(); }, T);
  s = await st(page);
  check('無操作：成功しない（街で時間切れ）', s.phase === 'result' && !s.result.success && s.stats.collisions >= 8, s);
  await page.click('#retryBtn');
  await page.evaluate(T => { for (let i = 0; i < Math.round((T - 3) * 60); i++) __game.tick(1 / 60); __game.draw(); }, T);
  s = await st(page);
  check('v2.4：ホーム以外（街）では残り10秒以下でも発車ベル・放送なし（BGM は鳴っている）', s.area !== 'ホーム' && s.timeLeft < 10 && !s.bell && s.announceT < 0 && s.bgm, { area: s.area, bell: s.bell });
  await page.evaluate(() => { for (let i = 0; i < Math.round(2.9 * 60); i++) __game.tick(1 / 60); for (let i = 0; i < 70; i++) __game.step(1 / 60); });
  await shot(page, '26_depart_town');
  check('街で時間切れ→「発車しました」表示', (await st(page)).phase === 'depart' && await page.evaluate(() => getComputedStyle(document.getElementById('departMsg')).opacity === '1'));
  await page.evaluate(() => { for (let i = 0; i < 200; i++) __game.step(1 / 60); });
  await shot(page, '27_result_fail_town');
  s = await st(page);
  console.log('     失敗経路(無操作):', JSON.stringify({ remainM: s.result.remainM, fare: s.result.fare, stats: s.stats }));

  // ---------- 連打だけ（ステアなし）----------
  await page.click('#retryBtn');
  await page.evaluate(T => { for (let i = 0; i < (T + 5) * 60; i++) { if (i % 6 === 0) __game.tap(); __game.tick(1 / 60); } __game.draw(); }, T);
  s = await st(page);
  check('連打だけ（10回/秒）：成功しない', s.phase === 'result' && !s.result.success, s.result);

  // ---------- タイトルへ ----------
  await page.click('#titleBtn');
  check('タイトルへ戻る（ベスト表示）', (await page.textContent('#bestTitle')).includes('ベスト'));
  check('ページエラー・外部リクエストなし', errors.length === 0, errors);
  await page.close();

  // ---------- 小さいスマホ・PC ----------
  for (const [name, vp] of [['28_small_360x640', { width: 360, height: 640 }], ['29_pc_1280x720', { width: 1280, height: 720 }]]) {
    const o = await open(browser, vp);
    await o.page.evaluate(() => __game.draw());
    await shot(o.page, name + '_title');
    await o.page.click('#startBtn');
    await auto(o.page, { steer: 'plan' }, 's.s >= 165', 20);
    await shot(o.page, name + '_run');
    const box = await o.page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { w: r.width, h: r.height }; });
    check(`${name}: 9:16 で画面内に収まる`, Math.abs(box.w / box.h - 9 / 16) < 0.01 && box.h <= vp.height + 0.5 && box.w <= vp.width + 0.5, box);
    check(`${name}: エラーなし`, o.errors.length === 0, o.errors);
    await o.page.close();
  }

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed  （shots/ に保存）`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
