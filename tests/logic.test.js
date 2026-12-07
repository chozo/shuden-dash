// 純ロジックのテスト（ブラウザ不要）：node tests/logic.test.js
const assert = require('assert');
const L = require('../src/logic.js');
const bots = require('./bots.js');
const { mulberry32 } = bots;
// 同じ条件のボット走行は1回だけ回して使い回す（結果は読むだけ。制限時間などを一時的に変えた走行は CFG もキーに含める）
const botCache = new Map();
function runBot(o) {
  const lg = o.logic || L;
  const key = JSON.stringify(Object.assign({}, o, { logic: lg === L ? 'v2.3' : lg === V22 ? 'v2.2' : lg === V21 ? 'v2.1' : lg === V2 ? 'v2' : 'v1' })) + '|' + JSON.stringify(lg.CFG);
  if (!botCache.has(key)) botCache.set(key, bots.runBot(o));
  return botCache.get(key);
}
const V1 = require('./fixtures/logic_v1.js');     // v1 のロジック（前後比較用。プロジェクト内に保存したもの）
const V2 = require('./fixtures/logic_v2.js');     // v2 のロジック（v2→v2.1 の前後比較用）
const V21 = require('./fixtures/logic_v21.js');   // v2.1 のロジック（v2.1→v2.2 の前後比較用。index_v21_backup.html から取り出したもの）
const V22 = require('./fixtures/logic_v22.js');   // v2.2 のロジック（v2.2→v2.3 の前後比較用。v2.3 の作業前の src/logic.js）
const CFG = L.CFG;

let pass = 0, fail = 0;
const rows = [];
function test(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
const fmt = r => `${r.success ? '成功' : '失敗'} 残り${r.timeLeft.toFixed(1)}秒 到達${r.s.toFixed(0)}m 衝突${r.stats.collisions} 改札エラー${r.stats.gateFails} ${r.route || '-'}${r.result && !r.result.success ? ' タクシー' + L.yen(r.result.fare) : ''}`;
function bot(name, opts) { const r = runBot(opts); rows.push([name, fmt(r)]); return r; }

// 一定の操作で一定時間進める小道具
function sim(g, sec, each, rng) {
  const dt = 1 / 60; let t = 0;
  while (t < sec && g.phase === 'play') { if (each) each(g, t); L.update(g, dt, rng || Math.random); t += dt; }
  return g;
}

// ---------------- 基本：距離・タイマー ----------------
test('コース配分（v2）：街540m／駅内460m（ホーム310m）、全長1000m。v1 は 540/360/900', () => {
  assert.strictEqual(CFG.townEnd, 540);
  assert.strictEqual(CFG.doorS, 1000);
  assert.strictEqual(CFG.doorS - CFG.townEnd, 460);
  assert.strictEqual(CFG.doorS - CFG.climbEnd, 310);
  assert.strictEqual(V1.CFG.doorS, 900);
  rows.push(['コース配分 v1→v2', `街:駅内 540:360 → 540:460（${(540 / 10).toFixed(0)}:${(460 / 10).toFixed(0)}）、ホーム ${V1.CFG.doorS - V1.CFG.climbEnd}m → ${CFG.doorS - CFG.climbEnd}m、制限時間 ${V1.CFG.timeLimit}秒 → ${CFG.timeLimit}秒`]);
});
test('タイマー：制限時間から減り、全力疾走で距離が増える（障害物の無い最初の3秒）', () => {
  const g = L.start(L.createGame());
  sim(g, 3);
  assert.ok(Math.abs(g.timeLeft - (CFG.timeLimit - 3)) < 0.02, g.timeLeft);
  const expect = 3 * CFG.runSpeed - CFG.runSpeed * CFG.runSpeed / (2 * CFG.accel);   // 停止からの加速込み
  assert.ok(Math.abs(g.p.s - expect) < 0.5, g.p.s + ' vs ' + expect);
  assert.strictEqual(L.remainM(g), Math.ceil(CFG.doorS - g.p.s - 1e-6));
});
test('表示の丸め：残り時間は0.1秒切り上げ。0.0 表示＝発車の瞬間', () => {
  assert.strictEqual(L.dispTime(0.01), '0.1');
  assert.strictEqual(L.dispTime(0), '0.0');
  assert.strictEqual(L.dispTime(12.30), '12.3');
  assert.strictEqual(L.dispTime(12.31), '12.4');
  // 発車の判定：timeLeft が 0 になったフレームで depart に移る
  const g = L.start(L.createGame());
  g.timeLeft = 0.005;
  L.update(g, 1 / 60, Math.random);
  assert.strictEqual(g.phase, 'depart');
  assert.strictEqual(L.dispTime(g.timeLeft), '0.0');
});
test('時間切れで「発車」→ 結果へ。カウントダウンは何をしても止まらない', () => {
  const g = L.start(L.createGame());
  sim(g, CFG.timeLimit + 5);
  assert.strictEqual(g.phase, 'depart');
  assert.strictEqual(g.result.success, false);
  L.update(g, CFG.departTime + 0.01, Math.random);
  assert.strictEqual(g.phase, 'result');
});

// ---------------- 衝突 ----------------
test('衝突＝転倒して約3秒ロス（即終了にならない）、同じ障害物には二度当たらない', () => {
  // 最初の看板(45m, x=0)に正面から当たる場合と、よけた場合で 70m 到達時刻を比べる
  const reach = (x) => { const g = L.start(L.createGame()); L.setTargetX(g, x); let t = 0; while (g.p.s < 70 && t < 20) { L.update(g, 1 / 120, Math.random); t += 1 / 120; } return { t, g }; };
  const hitRun = reach(0), clean = reach(-3.0);
  assert.strictEqual(hitRun.g.stats.collisions, 1);
  assert.strictEqual(clean.g.stats.collisions, 0);
  const loss = hitRun.t - clean.t;
  rows.push(['衝突1回のロス（実測）', loss.toFixed(2) + '秒']);
  assert.ok(loss > 2.7 && loss < 3.4, 'loss=' + loss);
  assert.strictEqual(hitRun.g.phase, 'play');
});
test('衝突は何回でも即終了しない（10回当たってもプレイ続行）', () => {
  const g = L.start(L.createGame());
  sim(g, 60, gg => L.setTargetX(gg, 0));
  assert.ok(g.stats.collisions >= 8, 'collisions=' + g.stats.collisions);
  assert.strictEqual(g.phase, 'play');
});
test('転倒中は前進ゼロ・カウントダウンは進む', () => {
  const g = L.start(L.createGame());
  sim(g, 10, gg => L.setTargetX(gg, 0));
  let n = 0; while (g.sub !== 'fall' && n++ < 2000) L.update(g, 1 / 120, Math.random);
  const s0 = g.p.s, t0 = g.timeLeft;
  L.update(g, 1.5, Math.random);
  assert.strictEqual(g.sub, 'fall');
  assert.strictEqual(g.p.s, s0);
  assert.ok(Math.abs(t0 - g.timeLeft - 1.5) < 1e-6);
});

// ---------------- 改札 ----------------
function toGate(rng) {
  const g = L.start(L.createGame());
  g.p.s = 520; g.p.x = 0; g.p.v = CFG.runSpeed; g.t = 40; g.timeLeft = 50;
  for (const o of g.obs) if (o.s < 530) o.hit = true;    // 街の障害物は通過済み扱い
  let n = 0; while (g.sub !== 'gate' && n++ < 10000) L.update(g, 1 / 120, rng || Math.random);
  return g;
}
test('改札：手前で自動減速して止まり、タイミングバーが出る', () => {
  const g = toGate();
  assert.strictEqual(g.sub, 'gate');
  assert.strictEqual(g.gate.state, 'ready');
  assert.strictEqual(g.p.v, 0);
  assert.ok(CFG.gate.laneCenters.includes(g.p.x), 'レーン中央に寄る x=' + g.p.x);
});
test('改札：何もしなければ通過できない（無操作では止まったまま）', () => {
  const g = toGate();
  const s0 = g.p.s;
  sim(g, 30);
  assert.strictEqual(g.sub, 'gate');
  assert.strictEqual(g.p.s, s0);
});
test('改札：成功ゾーン内でタップ→通過（境界値 0.40／0.60 は成功、0.399／0.601 は失敗）', () => {
  for (const [p, ok] of [[0.4, true], [0.6, true], [0.5, true], [0.399, false], [0.601, false]]) {
    const g = toGate(); g.gate.t = 1; g.gate.p = p;
    assert.strictEqual(L.tap(g), ok ? 'gateOk' : 'gateNg', 'p=' + p);
  }
  const g = toGate(); g.gate.t = 1; g.gate.p = 0.5; L.tap(g);
  sim(g, 1);
  assert.ok(g.gate.passed && g.p.s > CFG.gate.s, '通過して走り出す');
});
test('改札：外すとエラーで約3秒止まり、その後バーが再び動く（再挑戦可）', () => {
  const g = toGate(); g.gate.t = 1; g.gate.p = 0.05;
  assert.strictEqual(L.tap(g), 'gateNg');
  assert.strictEqual(L.tap(g), null, 'エラー中のタップは無視');
  sim(g, 2.9);
  assert.strictEqual(g.gate.state, 'error');
  sim(g, 0.2);
  assert.strictEqual(g.gate.state, 'ready');
  assert.strictEqual(g.stats.gateFails, 1);
});
test('改札：バーが出た直後（0.3秒未満）のタップは「早すぎ」エラー', () => {
  const g = toGate(); g.gate.p = 0.5; g.gate.t = 0.1;
  assert.strictEqual(L.tap(g), 'gateNg');
  assert.strictEqual(g.gate.reason, 'early');
});
test('改札：連打（4〜30回/秒）では1000回試しても一度も通過しない', () => {
  for (const rate of [4, 8, 15, 30]) {
    let passed = 0;
    for (let seed = 1; seed <= 250; seed++) {
      const rng = mulberry32(seed);
      const g = toGate(rng);
      let acc = 0;
      sim(g, 20, (gg) => { acc += 1 / 60; while (acc >= 1 / rate) { acc -= 1 / rate; L.tap(gg, rng); } }, rng);
      if (g.gate.passed) passed++;
    }
    assert.strictEqual(passed, 0, `rate ${rate}/s passed ${passed}`);
  }
});
test('改札：バーの開始位置はランダム（最初の一打のタイミングでは決まらない）', () => {
  const ps = new Set();
  for (let seed = 1; seed <= 20; seed++) ps.add(toGate(mulberry32(seed)).gate.p.toFixed(2));
  assert.ok(ps.size >= 15, 'distinct=' + ps.size);
});

// ---------------- 階段／エスカレーター ----------------
// 階段/エスカレーターの所要時間。o.down: 'off'（降りてくる人なし＝v1 と同条件）| 'on' | [有効にする番号...]
// o.x: 階段に入る x、o.steer: true なら先読みでよける
function climbRun(route, rate, o) {
  o = o || {};
  const { plan } = require('./bots.js');
  const g = L.start(L.createGame());
  g.route = route; g.p.s = CFG.climb.start - 0.01; g.p.v = CFG.runSpeed; g.gate.passed = true; g.timeLeft = 500;
  g.p.x = o.x != null ? o.x : (route === 'stairs' ? -1.6 : 1.6);
  for (const ob of g.obs) ob.hit = true;
  let n = 0; while (g.sub !== 'climb' && n++ < 100) L.update(g, 1 / 120, Math.random);
  const dn = o.down || 'off';
  for (const d of g.down) d.hit = dn === 'off' ? true : (Array.isArray(dn) ? !dn.includes(d.i) : false);
  let t = 0, acc = 0, rp = 0;
  while ((g.sub === 'climb' || g.sub === 'fall') && t < 200) {
    if (o.steer && g.sub === 'climb') { rp -= 1 / 60; if (rp <= 0) { rp = 0.1; L.setTargetX(g, plan(g, 'stairs', { stairsRate: rate })); } }
    if (rate) { acc += 1 / 60; while (acc >= 1 / rate) { acc -= 1 / rate; L.tap(g); } }
    L.update(g, 1 / 60, Math.random); t += 1 / 60;
  }
  return { t, hits: g.stats.stairHits, g };
}
const climbTime = (route, rate) => climbRun(route, rate).t;
test('所要時間：階段（上手な連打）＜ エスカレーター ＜ 階段（無操作）', () => {
  const sGood = climbTime('stairs', 6), sMid = climbTime('stairs', 3), sMash = climbTime('stairs', 20), esc = climbTime('escalator', 0), sIdle = climbTime('stairs', 0);
  const escTap = climbTime('escalator', 10);
  rows.push(['階段 6回/秒', sGood.toFixed(1) + '秒'], ['階段 3回/秒', sMid.toFixed(1) + '秒'], ['階段 20回/秒（上限）', sMash.toFixed(1) + '秒'],
    ['エスカレーター（詰まり込み）', esc.toFixed(1) + '秒'], ['階段 無操作', sIdle.toFixed(1) + '秒']);
  assert.ok(sGood < esc && esc < sIdle, `${sGood} ${esc} ${sIdle}`);
  assert.ok(sIdle > 45, '無操作の階段は這う程度');
  assert.ok(Math.abs(escTap - esc) < 0.05, 'エスカレーターは操作不要（タップしても変わらない）');
});
test('エスカレーター：途中で前の人が詰まって数秒止まる', () => {
  const g = L.start(L.createGame());
  g.route = 'escalator'; g.p.s = CFG.climb.start - 0.01; g.p.v = 10; g.gate.passed = true; g.timeLeft = 500;
  const ev = [];
  sim(g, 30, gg => { ev.push(...gg.events); gg.events = []; });
  const jam = ev.find(e => e.type === 'jam'), end = ev.find(e => e.type === 'jamEnd');
  assert.ok(jam && end);
  assert.ok(Math.abs(end.t - jam.t - CFG.esc.jamTime) < 0.05);
});
test('分岐：630m 通過時の x で決まる（左＝階段、右＝エスカレーター）', () => {
  for (const [x, route] of [[-2, 'stairs'], [2, 'escalator'], [-0.5, 'stairs'], [0.5, 'escalator']]) {
    const g = L.start(L.createGame());
    g.p.s = CFG.forkS - 3; g.p.x = x; g.p.v = CFG.runSpeed; g.gate.passed = true; g.t = 50;
    for (const o of g.obs) o.hit = true;
    L.setTargetX(g, x);
    sim(g, 0.5);
    assert.strictEqual(g.route, route);
    const [lo, hi] = L.laneBounds(g);
    assert.ok(route === 'stairs' ? hi < 0 : lo > 0, '選んだ側から出られない');
  }
});


// ---------------- v2：階段の降りてくる人 ----------------
test('階段：降りてくる人は上から下へ移動してくる（c = c0 − v·τ）', () => {
  const g = L.start(L.createGame());
  g.route = 'stairs'; g.p.s = CFG.climb.start - 0.01; g.p.v = CFG.runSpeed; g.gate.passed = true; g.p.x = -3.0;
  for (const ob of g.obs) ob.hit = true;
  let n = 0; while (g.sub !== 'climb' && n++ < 100) L.update(g, 1 / 120, Math.random);
  const c0 = g.down.map(d => d.c);
  L.update(g, 1.0, Math.random);
  g.down.forEach((d, i) => { if (!d.hit) assert.ok(Math.abs((c0[i] - d.c) - CFG.stairs.down[i].v) < 0.02, `down${i}`); });
  assert.ok(CFG.stairs.down.length >= 5, '複数人');
});
test('階段：無警戒（左右に動かない）だと、どの位置から上っても6回/秒で必ず当たる', () => {
  const res = [];
  for (let x = CFG.stairs.xMin; x <= CFG.stairs.xMax + 1e-6; x += 0.25) {
    const r = climbRun('stairs', 6, { down: 'on', x });
    res.push(`${x.toFixed(2)}:${r.hits}`);
    assert.ok(r.hits >= 1, `x=${x} hits=${r.hits}`);
  }
  rows.push(['階段 無警戒 6回/秒（入る位置ごとの衝突回数）', res.join(' ')]);
});
test('階段：先読みでよければ 6回/秒でも 20回/秒でも当たらない（上手な連打で避けきれる）', () => {
  for (const rate of [6, 8, 20]) {
    for (const x of [-2.6, -1.6, -0.9]) {
      const r = climbRun('stairs', rate, { down: 'on', x, steer: true });
      assert.strictEqual(r.hits, 0, `rate=${rate} x=${x}`);
      if (x === -1.6) rows.push([`階段 ${rate}回/秒・よける（降りてくる人あり）`, r.t.toFixed(1) + '秒 衝突0']);
    }
  }
});
test('階段：降りてくる人に当たると転倒して約3秒ロス（何回でも続行）', () => {
  const clean = climbRun('stairs', 6, { down: 'off', x: -1.6 });
  const one = climbRun('stairs', 6, { down: [0], x: -1.6 });
  assert.strictEqual(one.hits, 1);
  const loss = one.t - clean.t;
  rows.push(['階段で衝突1回のロス（実測）', loss.toFixed(2) + '秒']);
  assert.ok(loss > 2.7 && loss < 3.4, 'loss=' + loss);
});
test('階段：タップした位置の側へよける（左端タップで左へ最大1.4m、範囲内に収まる）', () => {
  const g = L.start(L.createGame());
  g.route = 'stairs'; g.p.s = CFG.climb.start - 0.01; g.p.v = CFG.runSpeed; g.gate.passed = true; g.p.x = -1.6;
  for (const ob of g.obs) ob.hit = true; for (const d of g.down) d.hit = true;
  let n = 0; while (g.sub !== 'climb' && n++ < 100) L.update(g, 1 / 120, Math.random);
  L.tap(g, Math.random, -1); L.update(g, 0.3, Math.random);
  assert.ok(Math.abs(g.p.x - -3.0) < 0.01, 'x=' + g.p.x);
  L.tap(g, Math.random, 1); L.update(g, 0.3, Math.random);
  assert.ok(Math.abs(g.p.x - -1.6) < 0.01, 'x=' + g.p.x);
  L.tap(g, Math.random, 1); L.tap(g, Math.random, 1); L.update(g, 0.4, Math.random);
  assert.ok(g.p.x <= CFG.stairs.xMax + 1e-9, '階段の範囲を出ない');
});
test('エスカレーター側には降りてくる人がいない（所要時間は対向者の有無で変わらない）', () => {
  const a = climbRun('escalator', 0, { down: 'off' }), b = climbRun('escalator', 0, { down: 'on' });
  assert.strictEqual(b.hits, 0);
  assert.ok(Math.abs(a.t - b.t) < 0.02);
});

// ---------------- v2：街の新しい障害物 ----------------
// 指定の障害物だけを残し、x を固定して通過したときの衝突とロス
function passObstacle(idx, x, opts) {
  opts = opts || {};
  const d = L.OBSTACLES[idx];
  const run = (only) => {
    const g = L.start(L.createGame());
    g.p.s = d.s - 30; g.p.x = x; g.p.v = CFG.runSpeed; g.t = 20;
    if (d.s > CFG.gate.s) g.gate.passed = true;
    for (const o of g.obs) if (o.i !== only) o.hit = true;
    L.setTargetX(g, x);
    const ev = [];
    let t = 0, minDx = Infinity;
    while (g.p.s < d.s + 15 && t < 20) {
      L.update(g, 1 / 120, Math.random); t += 1 / 120;
      ev.push(...g.events); g.events = [];
      const o = g.obs[idx];
      if (o.s > g.p.s) minDx = Math.min(minDx, Math.abs(o.x - g.p.x));
    }
    return { t, g, ev, minDx, o: g.obs[idx] };
  };
  const r = run(idx), base = run(-1);
  return Object.assign(r, { hits: r.g.stats.collisions, loss: r.t - base.t });
}
const idxOf = k => L.OBSTACLES.findIndex(o => o.k === k);
test('新障害物：街に 寝転ぶ酔っ払い／吐いている人／キャッチ が各3体以上、既存タイプも残る', () => {
  const town = L.OBSTACLES.filter(o => o.s < CFG.townEnd);
  const cnt = {}; for (const o of town) cnt[o.k] = (cnt[o.k] || 0) + 1;
  for (const k of ['sleeper', 'vomit', 'tout']) assert.ok(cnt[k] >= 3, k + '=' + cnt[k]);
  for (const k of ['drunk', 'thug', 'fence', 'pole', 'sign', 'trash', 'bike']) assert.ok(cnt[k] >= 1, k);
  const v1town = V1.OBSTACLES.filter(o => o.s < 540).length;
  rows.push(['街の障害物 v1→v2', `${v1town}個 → ${town.length}個（${Object.entries(cnt).map(([k, v]) => k + v).join(' ')}）`]);
});
test('寝転ぶ酔っ払い：幅が広い（中心から±1.2mは当たる・±1.4mなら抜けられる）、当たると約3秒ロス', () => {
  const i = idxOf('sleeper'), d = L.OBSTACLES[i];
  assert.ok(L.SIZE.sleeper[0] >= 0.9, '幅の半分≥0.9m（人ひとり分の3倍）');
  for (const dx of [0, -1.2, 1.2]) {
    const x = L.clamp(d.x + dx, -CFG.halfWidth, CFG.halfWidth);
    assert.strictEqual(passObstacle(i, x).hits, 1, 'dx=' + dx);
  }
  for (const dx of [-1.4, 1.4]) {
    const x = d.x + dx; if (Math.abs(x) > CFG.halfWidth) continue;
    assert.strictEqual(passObstacle(i, x).hits, 0, 'dx=' + dx);
  }
  const r = passObstacle(i, d.x);
  rows.push(['寝転ぶ酔っ払い 衝突ロス', r.loss.toFixed(2) + '秒']);
  assert.ok(r.loss > 2.7 && r.loss < 3.4, 'loss=' + r.loss);
});
test('吐いている人：道の端。端に寄りすぎると当たり、中央寄りなら当たらない。約3秒ロス', () => {
  for (const i of L.OBSTACLES.map((o, j) => o.k === 'vomit' ? j : -1).filter(j => j >= 0)) {
    const d = L.OBSTACLES[i], side = Math.sign(d.x);
    assert.ok(Math.abs(d.x) >= 2.5, '道の端に配置');
    assert.strictEqual(passObstacle(i, side * 3.2).hits, 1, '端すぎ');
    assert.strictEqual(passObstacle(i, side * 2.2).hits, 1, 'やや端');
    assert.strictEqual(passObstacle(i, side * 1.6).hits, 0, '中央寄り');
    assert.strictEqual(passObstacle(i, 0).hits, 0, '中央');
  }
  const r = passObstacle(idxOf('vomit'), 2.8);
  rows.push(['吐いている人 衝突ロス', r.loss.toFixed(2) + '秒']);
  assert.ok(r.loss > 2.7 && r.loss < 3.4, 'loss=' + r.loss);
});
test('キャッチ：近づくと声をかけて寄ってくる（横・手前へ）。捕まると約3秒の足止め', () => {
  const i = idxOf('tout'), d = L.OBSTACLES[i];
  const r = passObstacle(i, 0);
  assert.ok(r.ev.some(e => e.type === 'call' && e.idx === i), '声かけイベント');
  assert.ok(Math.abs(r.o.x - d.x) >= 1.5 || r.hits === 1, '横に寄ってくる x=' + r.o.x);
  assert.ok(r.o.s < d.s - 0.5, '手前に出てくる s=' + r.o.s);
  assert.strictEqual(r.hits, 1, '真ん中を走ると捕まる');
  assert.ok(r.g.stats.hitKinds.tout === 1);
  rows.push(['キャッチ 足止めロス', r.loss.toFixed(2) + '秒']);
  assert.ok(r.loss > 2.7 && r.loss < 3.4, 'loss=' + r.loss);
  // 反対側の端を走れば届かない（寄れるのは横2mまで）
  const far = passObstacle(i, -Math.sign(d.x) * 2.8);
  assert.strictEqual(far.hits, 0);
  // 遠いうちは動かない
  const g = L.start(L.createGame()); g.p.s = d.s - 40; for (const o of g.obs) if (o.i !== i) o.hit = true;
  L.update(g, 0.2, Math.random);
  assert.strictEqual(g.obs[i].x, d.x); assert.strictEqual(g.obs[i].active, false);
});
test('既存の障害物（千鳥足・チンピラ・工事フェンス）の判定も v1 どおり', () => {
  const fence = L.OBSTACLES.findIndex(o => o.k === 'fence' && o.hw === 1.4);
  const fd = L.OBSTACLES[fence];
  assert.strictEqual(passObstacle(fence, fd.x).hits, 1);
  assert.strictEqual(passObstacle(fence, fd.x + (fd.x < 0 ? 2.2 : -2.2)).hits, 0);
  const thug = idxOf('thug');
  assert.strictEqual(passObstacle(thug, 0).hits, 1, 'チンピラは正面に立ちはだかる');
  const dr = idxOf('drunk'); const r = passObstacle(dr, L.OBSTACLES[dr].x);
  assert.ok(r.g.obs[dr].x !== L.OBSTACLES[dr].x || r.hits === 1, '千鳥足で横に動く');
});

// ---------------- v2：コンコースの混雑 ----------------
const conc = list => list.filter(o => o.s > 540 && o.s < 660);
test('コンコースの人の数：v1 の2倍以上（実測して記録）', () => {
  const ppl1 = conc(V1.OBSTACLES).filter(o => V1.PEOPLE[o.k]).length, all1 = conc(V1.OBSTACLES).length;
  const ppl2 = conc(L.OBSTACLES).filter(o => L.PEOPLE[o.k]).length, all2 = conc(L.OBSTACLES).length;
  rows.push(['コンコース（540〜660m）の歩行者 v1→v2', `${ppl1}人 → ${ppl2}人（${(ppl2 / ppl1).toFixed(1)}倍）、障害物全体 ${all1} → ${all2}、10mあたり ${(ppl1 / 12).toFixed(2)} → ${(ppl2 / 12).toFixed(2)}人`]);
  assert.ok(ppl2 >= ppl1 * 2, `${ppl1} -> ${ppl2}`);
  const kinds = new Set(conc(L.OBSTACLES).map(o => o.k));
  for (const k of ['walker', 'commuter', 'liner', 'oncoming']) assert.ok(kinds.has(k), '種類: ' + k);
  const plat1 = V1.OBSTACLES.filter(o => o.s > 690 && V1.PEOPLE[o.k]).length, plat2 = L.OBSTACLES.filter(o => o.s > CFG.climbEnd && L.PEOPLE[o.k]).length;
  rows.push(['ホームの歩行者 v1→v2', `${plat1}人/210m → ${plat2}人/310m（10mあたり ${(plat1 / 21).toFixed(2)} → ${(plat2 / 31).toFixed(2)}人）`]);
});
test('コンコースの人も衝突対象（列の人に正面から当たると転倒）', () => {
  const i = idxOf('liner');
  const r = passObstacle(i, L.OBSTACLES[i].x);
  assert.ok(r.hits >= 1 && r.g.stats.hitKinds.liner >= 1, JSON.stringify(r.g.stats.hitKinds));
});
test('コンコース：混雑していても通り抜けられる隙間が常に残る（上手なボットの通過中、最も広い隙間 ≥ 1.0m）', () => {
  for (const route of ['stairs', 'escalator']) {
    const r = runBot({ steer: 'plan', gate: 'good', stairsRate: 6, route });
    rows.push([`コンコース通過中の最小の「最も広い隙間」（${route}）`, r.minGapConcourse.toFixed(2) + 'm（人ひとりの幅 ' + (CFG.playerHalfW * 2).toFixed(2) + 'm）']);
    assert.ok(r.minGapConcourse >= 1.0, 'gap=' + r.minGapConcourse);
    const hitsIn = r.events.filter(e => e.type === 'hit' && e.s > 540 && e.s < 690).length;
    assert.strictEqual(hitsIn, 0, '上手なら駅構内で当たらない');
  }
});
test('先読みが短い（0.8秒・判断0.2秒ごと）ボットでも、混雑を抜けて成功できる', () => {
  const r = bot('反応が遅め：先読み0.8秒・判断0.2秒ごと・階段6回/秒', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', look: 0.8, replan: 0.2 });
  assert.ok(r.success, fmt(r));
});

// ---------------- v2：ホーム延長と電車の見え方 ----------------
test('ホーム：上がりきった直後は電車が 200m 以上先（霧の向こう）。電車の扉位置に乗車位置がある', () => {
  assert.ok(CFG.trainRearS - CFG.climbEnd >= 200, 'rear=' + CFG.trainRearS);
  assert.ok(CFG.doorList.some(s => Math.abs(s - CFG.doorS) < 1e-9), '目標ドアは電車のドア位置');
  assert.ok(CFG.doorList.every(s => s > CFG.climbEnd + 200));
  const r = runBot({ steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' });
  const platT = r.tPlatform, endT = CFG.timeLimit - r.timeLeft;
  rows.push(['ホームを走る時間（上手）', `${(endT - platT).toFixed(1)}秒（v1 は約15.7秒）`]);
  assert.ok(endT - platT > 20, 'ホームをしばらく走る');
});

// ---------------- v2.2：1両目＝女性専用車両、ゴール＝2両目の最初の扉 ----------------
const V22_ONLY = ['doorList', 'goalDoorIdx', 'ladies', 'trainRearS'];
const V23_ONLY = ['crowd'];   // v2.3 で増えた設定（混雑モード）
test('v2.2：電車の配置。1両目（976–996m）は女性専用車両、ゴール（1000m）は2両目の最初の扉', () => {
  assert.strictEqual(CFG.trainRearS, 976);
  assert.strictEqual(V21.CFG.trainRearS, 996);
  assert.strictEqual(CFG.doorList[CFG.goalDoorIdx], CFG.doorS, 'ゴール＝doorList[3]');
  const before = CFG.doorList.filter(s => s < CFG.doorS);
  assert.deepStrictEqual(before, [980, 986, 992], 'ゴールの手前の扉は女性専用車両の3つだけ');
  assert.deepStrictEqual(CFG.ladies.doors, before);
  assert.strictEqual(CFG.ladies.from, CFG.trainRearS);
  assert.strictEqual(CFG.ladies.to, CFG.trainRearS + CFG.carLen);
  assert.ok(CFG.ladies.to < CFG.doorS && CFG.doorS - CFG.ladies.to === 4, '2両目の車端からゴールの扉まで 4m');
  rows.push(['v2.2 電車の配置', `最後尾 996m → ${CFG.trainRearS}m（編成 ${CFG.trainRearS}–${CFG.trainRearS + CFG.trainCars * CFG.carLen}m）。1両目 ${CFG.ladies.from}–${CFG.ladies.to}m＝女性専用車両（扉 ${CFG.ladies.doors.join('/')}m）、ゴール ${CFG.doorS}m＝2両目の最初の扉`]);
});
// ホームの終盤を、指定した x で障害物なしに走らせる
function runEnd(fromS, x, untilS, o) {
  o = o || {};
  const g = L.start(L.createGame());
  g.p.s = fromS; g.p.x = x; g.p.v = CFG.runSpeed; g.gate.passed = true; g.route = 'stairs'; g.t = 70; g.timeLeft = o.timeLeft || 20;
  for (const ob of g.obs) ob.hit = true;
  L.setTargetX(g, x);
  const ev = [];
  let n = 0;
  while (g.phase === 'play' && g.p.s < untilS && n++ < 20000) { L.update(g, o.dt || 1 / 120, Math.random); ev.push(...g.events); g.events = []; }
  return { g, ev };
}
test('v2.2：女性専用車両の開いた扉の前では成功しない（扉の真横・電車側の端・止まっても）。ゴールの扉でのみ成功', () => {
  for (const ds of CFG.ladies.doors) {
    for (const x of [CFG.halfWidth, 2.4, 0]) {
      // 扉の 3m 手前から扉の 1m 先まで走る（扉の位置ちょうどを必ず通る）
      const { g } = runEnd(ds - 3, x, ds + 1);
      assert.strictEqual(g.phase, 'play', `扉${ds}m x=${x} で乗車扱いになった`);
      assert.strictEqual(g.result, null);
      assert.ok(g.p.s > ds, '扉を通過して走り続ける');
    }
    // 扉の位置ぴったりに置いて時間を進めても乗車にならない（扉の前で止まって進まない状況）
    const g = L.start(L.createGame());
    g.p.s = ds; g.p.x = CFG.halfWidth; g.gate.passed = true; g.route = 'stairs'; g.t = 70; g.timeLeft = 20; g.sub = 'fall'; g.p.fallT = 0; g.p.fallReturn = 'run'; g.p.sideX = g.p.x; g.p.fallX = g.p.x;
    for (const ob of g.obs) ob.hit = true;
    L.update(g, 1.0, Math.random);
    assert.strictEqual(g.phase, 'play', `扉${ds}m の前で立ち止まっても乗車にならない`);
  }
  // 女性専用車両の手前から走ると、ゴールの扉（1000m）で初めて乗車
  const { g, ev } = runEnd(CFG.ladies.from - 10, CFG.halfWidth, CFG.doorS + 5);
  assert.strictEqual(g.phase, 'board');
  assert.strictEqual(g.p.s, CFG.doorS);
  assert.ok(g.result.success);
  const board = ev.find(e => e.type === 'board');
  const doorsPassed = ev.filter(e => e.type === 'ladiesDoor').map(e => e.s);
  assert.deepStrictEqual(doorsPassed, CFG.ladies.doors, '女性専用車両の3つの扉の前を通ってから');
  assert.ok(ev.filter(e => e.type === 'ladiesDoor').every(e => e.t < board.t));
  // 旧ロジック（v2.1）では 1000m が最初の扉だった＝同じ位置でゴール（ゴール位置は変わっていない）
  assert.strictEqual(V21.CFG.doorS, CFG.doorS);
  rows.push(['v2.2 乗車判定', `女性専用車両の扉 ${CFG.ladies.doors.join('/')}m では乗れず通過、${CFG.doorS}m（2両目の最初の扉）で乗車`]);
});
test('v2.2：心情表示のイベント（区間に入ると①、開いた扉の前で②）。進行は止まらない', () => {
  const { g, ev } = runEnd(CFG.ladies.seeS - 5, 2.4, CFG.doorS + 5);
  const lad = ev.filter(e => e.type === 'ladies');
  assert.deepStrictEqual(lad.map(e => e.stage), [1, 2]);
  assert.ok(lad[0].s >= CFG.ladies.seeS && lad[0].s < CFG.ladies.seeS + 0.2);
  assert.ok(lad[1].s >= CFG.ladies.doorsS && lad[1].s < CFG.ladies.doorsS + 0.2);
  assert.strictEqual(g.phase, 'board', '止まらずにゴールまで走れる');
  // 走る速さはイベントで変わらない：seeS−5 → ゴールまでの時間が全力疾走そのもの
  const tRun = ev.find(e => e.type === 'board').t - 70;
  const expect = (CFG.doorS - 0.3 - (CFG.ladies.seeS - 5)) / CFG.runSpeed;
  assert.ok(Math.abs(tRun - expect) < 0.02, `${tRun} vs ${expect}`);
  assert.strictEqual(L.ladiesStage(CFG.ladies.seeS - 0.01), 0);
  assert.strictEqual(L.ladiesStage(CFG.ladies.seeS), 1);
  assert.strictEqual(L.ladiesStage(CFG.ladies.doorsS), 2);
  assert.strictEqual(L.ladiesStage(CFG.doorS), 0);
});
test('v2.2：女性専用車両の区間で時間切れ→結果に「電車には着いたのに」の印（atLadies）。タクシー代は従来どおり', () => {
  const at = (s) => { const g = L.start(L.createGame()); g.p.s = s; g.gate.passed = true; g.route = 'stairs'; g.timeLeft = 0.004; for (const ob of g.obs) ob.hit = true; L.update(g, 1 / 60, Math.random); return g; };
  for (const s of [CFG.ladies.lostFrom, 980, 986.4, 995, 999.5]) {
    const g = at(s);
    assert.strictEqual(g.phase, 'depart');
    assert.strictEqual(g.result.atLadies, true, 's=' + s);
    assert.strictEqual(g.result.remainM, Math.ceil(CFG.doorS - s - 1e-6));
    assert.strictEqual(g.result.fare, L.taxiFare(g.result.remainM));
  }
  for (const s of [900, CFG.ladies.lostFrom - 0.5, 700, 300]) assert.strictEqual(at(s).result.atLadies, false, 's=' + s);
  const g = at(986.4);
  rows.push(['v2.2 女性専用車両の横で時間切れ（986.4m）', `あと${g.result.remainM}m タクシー${L.yen(g.result.fare)}（atLadies=${g.result.atLadies}）`]);
});
test('v2.2：ゴール位置・距離・制限時間・コース配分・障害物・調整値は v2.1 と同一（違いは電車の配置と女性専用車両の定義だけ）', () => {
  assert.strictEqual(CFG.doorS, 1000);
  assert.strictEqual(CFG.timeLimit, 97);
  const strip = c => { const o = JSON.parse(JSON.stringify(c)); for (const k of V22_ONLY.concat(V23_ONLY)) delete o[k]; return o; };
  assert.deepStrictEqual(strip(CFG), strip(V21.CFG), 'CFG が v2.1 と違う');
  assert.deepStrictEqual(strip(CFG), strip(V2.CFG), 'CFG が v2 と違う');
  assert.deepStrictEqual(L.OBSTACLES, V21.OBSTACLES, '障害物の配置が v2.1 と違う');
  for (const k of Object.keys(V21.SIZE)) assert.deepStrictEqual(L.SIZE[k], V21.SIZE[k], 'SIZE.' + k);   // v2.3 で増えた種類は除く
  assert.strictEqual(Object.keys(V21.SIZE).length, Object.keys(V22.SIZE).length);
  const diffKeys = Object.keys(CFG).filter(k => !V23_ONLY.includes(k) && JSON.stringify(CFG[k]) !== JSON.stringify(V21.CFG[k]));
  assert.deepStrictEqual(diffKeys.sort(), V22_ONLY);
  rows.push(['v2.2 CFG の差分（v2.1 比）', diffKeys.join('・') + ' のみ（doorS=' + CFG.doorS + '・timeLimit=' + CFG.timeLimit + ' は同じ）']);
});
test('v2.2：バランスが v2.1・v2 と完全に同じ（同じ操作・同じ乱数で結果が一致）', () => {
  const cases = [
    ['上手・階段', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' }],
    ['上手・エスカレーター', { steer: 'plan', gate: 'good', route: 'escalator' }],
    ['衝突6回・階段', { steer: 'plan', crashes: 6, gate: 'good', stairsRate: 6, route: 'stairs' }],
    ['改札2回失敗・エスカレーター', { steer: 'plan', gate: { failFirst: 2 }, route: 'escalator' }],
    ['無操作', { steer: 'none' }],
  ];
  // v2.3：混雑モードが入ったので、ここでは v2.2 のロジック（fixtures/logic_v22.js）を v2.1・v2 と比べる（v2.3 との比較は下の v2.3 のテスト）
  for (const [name, o] of cases) {
    const a = runBot(Object.assign({ logic: V22 }, o)), b = runBot(Object.assign({ logic: V21 }, o)), c = runBot(Object.assign({ logic: V2 }, o));
    assert.strictEqual(fmt(a), fmt(b), name + '（v2.1）');
    assert.strictEqual(a.timeLeft, b.timeLeft, name);
    assert.strictEqual(fmt(a), fmt(c), name + '（v2）');
    rows.push([`v2.2＝v2.1＝v2：${name}`, fmt(a)]);
  }
});

// ---------------- v2.3：混雑モード（ホームに上がった瞬間の残り時間が30秒以上なら、ホームの先に人を増やす）----------------
const crowdObs = g => g.obs.filter(o => o.crowd);
const platPeople = list => list.filter(o => o.s > CFG.climbEnd && o.s < CFG.doorS && L.PEOPLE[o.k]);
// エスカレーターの終わり近く（詰まりは済み）から、指定の残り時間でホームに上がらせる
function toPlatform(timeLeft, o) {
  o = o || {};
  const g = L.start(L.createGame());
  g.route = 'escalator'; g.gate.passed = true; g.sub = 'climb'; g.t = 60;
  g.climb = { c: CFG.climb.len - (o.climbLeft != null ? o.climbLeft : 0.3), target: 0, jamLeft: 0, t: 0 };
  g.p.s = CFG.climb.start + g.climb.c; g.p.x = 1.6; g.timeLeft = timeLeft;
  for (const ob of g.obs) if (ob.s < CFG.climbEnd) ob.hit = true;
  const ev = [];
  let n = 0;
  while (g.crowd == null && g.phase === 'play' && n++ < 2000) {
    if (o.each) o.each(g);
    L.update(g, o.dt || 1 / 60, Math.random); ev.push(...g.events); g.events = [];
  }
  return { g, ev };
}
test('v2.3：v2.2 からの変更は混雑モードの追加だけ（CFG の差分は crowd のみ・v2.2 の障害物はそのまま・制限時間97秒／ゴール1000m）', () => {
  const diff = Object.keys(CFG).filter(k => JSON.stringify(CFG[k]) !== JSON.stringify(V22.CFG[k]));
  assert.deepStrictEqual(diff, ['crowd']);
  assert.strictEqual(CFG.timeLimit, 97); assert.strictEqual(CFG.doorS, 1000); assert.strictEqual(CFG.crowd.minLeft, 30);
  assert.deepStrictEqual(L.OBSTACLES, V22.OBSTACLES);
  assert.deepStrictEqual(L.DEFS.slice(0, L.OBSTACLES.length), V22.OBSTACLES, 'g.obs の先頭は v2.2 と同じ並び');
  for (const k of Object.keys(V22.SIZE)) assert.deepStrictEqual(L.SIZE[k], V22.SIZE[k]);
  assert.ok(L.CROWD.length > 0 && L.CROWD.every(d => d.crowd));
});
test('v2.3：判定は「ホームに上がった瞬間」の1回だけ。階段・エスカレーターの途中では未判定、追加の人は存在しない', () => {
  // 上手ボットで、途中経過を見ながら最後まで走る
  const g = L.start(L.createGame());
  const r = runBot({ steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' });
  const ce = r.events.filter(e => e.type === 'crowd');
  assert.strictEqual(ce.length, 1, '判定イベントは1回');
  const pe = r.events.find(e => e.type === 'platform');
  assert.ok(ce[0].t - pe.t < 1 / 60 + 1e-9 && ce[0].t >= pe.t, '登りきったフレームで判定');
  assert.ok(Math.abs(ce[0].s - CFG.climbEnd) < 0.3, 'ホームの入口で判定 s=' + ce[0].s);
  // 途中（登る前・登っている最中）は未判定で、追加の人は off のまま（当たり判定・動きの対象外）
  const { g: h } = toPlatform(40, { climbLeft: 3, each: gg => { if (gg.sub === 'climb') { assert.strictEqual(gg.crowd, null); assert.ok(crowdObs(gg).every(o => o.off)); } } });
  assert.strictEqual(h.crowd, true);
  assert.ok(crowdObs(h).every(o => !o.off));
  assert.strictEqual(g.crowd, null, 'スタート直後は未判定');
});
test('v2.3：登りきった後に残り時間が30秒を切っても／30秒以上に戻しても再判定しない', () => {
  // ON → 残り時間を 10 秒に減らしても ON のまま（人は消えない）
  const a = toPlatform(40).g;
  assert.strictEqual(a.crowd, true);
  a.timeLeft = 10; sim(a, 1);
  assert.strictEqual(a.crowd, true); assert.ok(crowdObs(a).every(o => !o.off));
  // OFF → 残り時間を 60 秒に増やしても OFF のまま（人は出てこない）
  const b = toPlatform(25).g;
  assert.strictEqual(b.crowd, false);
  b.timeLeft = 60; const ev = [];
  sim(b, 3, gg => { ev.push(...gg.events); gg.events = []; });
  assert.strictEqual(b.crowd, false); assert.ok(crowdObs(b).every(o => o.off));
  assert.strictEqual(ev.filter(e => e.type === 'crowd').length, 0, '再判定イベントなし');
  // 混雑モードの判定関数を直接呼ぶ経路は無い（ホームに上がる処理からだけ）：platform イベント以外で crowdPending は立たない
  const c = L.start(L.createGame()); c.timeLeft = 50; sim(c, 5);
  assert.strictEqual(c.crowd, null);
});
test('v2.3：境界値。表示（0.1秒切り上げ）で「30.0」以上なら ON、「29.9」以下なら OFF。判定と表示の秒数は同じ値', () => {
  // 判定関数そのもの：表示の文字列と一致する
  for (let i = 0; i <= 3000; i++) {
    const t = 29.5 + i * 0.0002;
    assert.strictEqual(L.crowdOn(t), parseFloat(L.dispTime(t)) >= 30, 't=' + t);
  }
  assert.strictEqual(L.crowdOn(29.9), false); assert.strictEqual(L.dispTime(29.9), '29.9');
  assert.strictEqual(L.crowdOn(29.89), false);
  assert.strictEqual(L.crowdOn(29.95), true); assert.strictEqual(L.dispTime(29.95), '30.0');
  assert.strictEqual(L.crowdOn(30), true); assert.strictEqual(L.crowdOn(35), true); assert.strictEqual(L.crowdOn(29.0), false);
  // 実際にホームへ上がらせる：判定したフレームの最後の残り時間（＝そのフレームの HUD の数字）で判定している
  const seen = { on: 0, off: 0 };
  for (let i = 0; i <= 120; i++) {
    const t0 = 30.05 + i * 0.001;     // 登りきるまで約 0.14 秒 → 29.9〜30.0 付近で上がる
    for (const dt of [1 / 60, 1 / 30]) {
      const { g, ev } = toPlatform(t0, { dt });
      const e = ev.find(e => e.type === 'crowd');
      assert.ok(e, 'crowd イベント');
      assert.strictEqual(g.crowdDisp, L.dispTime(g.timeLeft), 'フレーム終わりの表示＝判定に使った秒数');
      assert.strictEqual(e.timeDisp, g.crowdDisp);
      assert.strictEqual(g.crowd, parseFloat(g.crowdDisp) >= 30, `表示 ${g.crowdDisp} で crowd=${g.crowd}`);
      if (g.crowdDisp === '29.9') { seen.off++; assert.strictEqual(g.crowd, false); }
      if (g.crowdDisp === '30.0') { seen.on++; assert.strictEqual(g.crowd, true); }
    }
  }
  assert.ok(seen.on > 0 && seen.off > 0, JSON.stringify(seen));
  rows.push(['v2.3 境界（ホームに上がったフレームの表示）', `「29.9」→ OFF（${seen.off}例）／「30.0」→ ON（${seen.on}例）`]);
});
test('v2.3：追加の人はホームに入った時点の視界（130m）より奥にだけ置く。3人組は4組、同じ方向（奥）へゆっくり歩く', () => {
  const minS = Math.min(...L.CROWD.map(d => d.s));
  assert.ok(minS >= CFG.climbEnd + CFG.crowd.viewAhead, `最も手前 ${minS}m（入口 ${CFG.climbEnd} + ${CFG.crowd.viewAhead}m より奥）`);
  assert.ok(L.CROWD.every(d => d.s < CFG.ladies.from), '女性専用車両より手前');
  // ホームに入った瞬間、追加の人は全員プレイヤーから 130m より遠い（描画の打ち切り距離の外＝目の前に突然出ない）
  const { g } = toPlatform(40);
  assert.ok(crowdObs(g).every(o => o.s - g.p.s > CFG.crowd.viewAhead), 'ON になった瞬間に見えている人はいない');
  const groups = {};
  for (const d of L.CROWD.filter(d => d.k === 'trio')) (groups[d.g] = groups[d.g] || []).push(d);
  const gs = Object.values(groups);
  assert.strictEqual(gs.length, 4);
  for (const m of gs) {
    assert.strictEqual(m.length, 3, '3人');
    assert.ok(m.every(d => d.s === m[0].s), '横一列に並ぶ');
    assert.ok(m.every(d => d.vs > 0 && d.vs <= CFG.runSpeed * 0.1), '同じ方向へ、走る速さの1割以下');
    const xs = m.map(d => d.x).sort((a, b) => a - b);
    for (let i = 1; i < 3; i++) {
      const gap = xs[i] - xs[i - 1] - 2 * L.SIZE.trio[0];
      assert.ok(gap >= 2 * CFG.playerHalfW + 0.4, `3人の間は体ひとつ分＋40cm以上（${gap.toFixed(2)}m）`);
    }
  }
  const cnt = {}; for (const d of L.CROWD) cnt[d.k] = (cnt[d.k] || 0) + 1;
  const p22 = platPeople(V22.OBSTACLES).length, add = L.CROWD.length;
  rows.push(['v2.3 混雑モードで増える人', `ホームの歩行者 ${p22}人 → ${p22 + add}人（+${add}人：3人組${gs.length}組=${cnt.trio}人・スマホ${cnt.phone}人・横切る${cnt.crosser}人・ふらっと${cnt.drifter}人）。配置 ${minS}〜${Math.max(...L.CROWD.map(d => d.s))}m`]);
  assert.ok(add >= p22, 'v2.2 のホームの人数と同じ以上を追加（2倍以上）');
});
test('v2.3：追加の人の動き（3人組は近づくと奥へ歩き出す・横切る人は横へ・ふらっと出る人は少しだけ進路へ）。OFF では動かない', () => {
  const { g } = toPlatform(40);
  const tr = crowdObs(g).find(o => o.k === 'trio'), cr = crowdObs(g).find(o => o.k === 'crosser'), dr = crowdObs(g).find(o => o.k === 'drifter');
  const s0 = tr.s, cx0 = cr.x, dx0 = dr.x;
  for (const ob of g.obs) if (!ob.crowd) ob.hit = true;
  L.setTargetX(g, 0);
  sim(g, 30, gg => { gg.p.invuln = 1; });
  assert.ok(tr.t0 >= 0 && tr.s > s0, '3人組が奥へ歩いた');
  assert.ok(Math.abs(cr.x - cx0) >= L.DEFS[cr.i].reach - 1e-6, '横切る人は向こう側まで');
  assert.ok(Math.abs(dr.x - dx0) <= L.DEFS[dr.i].reach + 1e-6 && Math.abs(dr.x - dx0) > 1, 'ふらっと出る人は少しだけ');
  const off = toPlatform(20).g;
  for (const ob of off.obs) if (!ob.crowd) ob.hit = true;
  sim(off, 25);
  assert.ok(crowdObs(off).every(o => o.off && o.s === L.DEFS[o.i].s && o.x === L.DEFS[o.i].x));
});
// 指定の追加の人だけを有効にしたホームを、x を固定して通る
function passCrowd(idxs, x, s0) {
  const g = L.start(L.createGame());
  g.p.s = s0; g.p.x = x; g.p.v = CFG.runSpeed; g.gate.passed = true; g.route = 'stairs'; g.t = 60; g.timeLeft = 40;
  g.crowd = true;
  for (const o of g.obs) { if (o.crowd) o.off = !idxs.includes(o.i); else o.hit = true; }
  L.setTargetX(g, x);
  let t = 0, minV = Infinity;
  while (g.p.s < s0 + 120 && t < 30) { L.update(g, 1 / 120, Math.random); t += 1 / 120; if (g.sub === 'run') minV = Math.min(minV, g.p.v); }
  return { g, t, minV };
}
test('v2.3：3人組に正面から当たると転倒（約3秒ロス）。3人の間はすり抜けられるが減速、大きく外を回れば減速なし', () => {
  const ids = L.DEFS.map((d, i) => d.g === 1 ? i : -1).filter(i => i >= 0);
  const xs = ids.map(i => L.DEFS[i].x);
  const s0 = L.DEFS[ids[0]].s - 70;
  const base = passCrowd([], 0, s0);
  const hit = passCrowd(ids, xs[1], s0);
  assert.strictEqual(hit.g.stats.collisions, 1);
  assert.strictEqual(hit.g.stats.hitKinds.trio, 1);
  const loss = hit.t - base.t;
  assert.ok(loss > 2.7 && loss < 3.6, 'loss=' + loss);
  const gapX = (xs[0] + xs[1]) / 2;
  const sq = passCrowd(ids, gapX, s0);
  assert.strictEqual(sq.g.stats.collisions, 0, '3人の間を抜けられる');
  assert.ok(sq.g.stats.squeezes === 1 && Math.abs(sq.minV - CFG.crowd.squeezeSpeed) < 1e-9, 'すり抜けで減速');
  const sqLoss = sq.t - base.t;
  // 3人組だけなら、外側（右端）を回ると減速しない
  const around = passCrowd(ids, CFG.halfWidth, s0);
  assert.strictEqual(around.g.stats.collisions, 0); assert.strictEqual(around.g.stats.squeezes, 0);
  assert.ok(Math.abs(around.t - base.t) < 0.02);
  rows.push(['v2.3 3人組', `正面衝突 ${loss.toFixed(2)}秒ロス／間をすり抜け ${sqLoss.toFixed(2)}秒ロス（${CFG.crowd.squeezeSpeed}m/s に減速）／外を回る 0秒`]);
  // 通常モード（crowd=false）では、同じ場所を通ってもすり抜け減速は起きない（v2.2 の人には減速なし）
  const g = L.start(L.createGame()); g.p.s = 850; g.p.x = 0; g.p.v = CFG.runSpeed; g.gate.passed = true; g.crowd = false; g.timeLeft = 40;
  sim(g, 6, gg => { gg.p.invuln = 1; L.setTargetX(gg, 0); });
  assert.strictEqual(g.stats.squeezes, 0);
});
test('v2.3：混雑の山場（3人組の所）は、どこを通っても「減速なしで抜けられる道」は無いが、必ず体が通る隙間がある', () => {
  // 3人組とまわりの追加の人を、上手ボットがそこへ着く時刻の位置に置いて、横断面を x ごとに調べる
  const r = runBot({ steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' });
  const res = [];
  for (const gi of [1, 2, 3, 4]) {
    const ids = L.DEFS.map((d, i) => d.g === gi ? i : -1).filter(i => i >= 0);
    const d0 = L.DEFS[ids[0]];
    const passS = d0.s + CFG.wakeDist * d0.vs / (CFG.runSpeed - d0.vs);   // 歩き出してから追いつく位置
    const near = L.CROWD.map((d, i) => ({ d, i: i + L.OBSTACLES.length })).filter(({ d }) => !d.vx && (d.k !== 'trio' || d.g === gi) && Math.abs((d.k === 'trio' ? passS : d.s) - passS) < 1.6);
    let free = 0, pass = 0;
    for (let x = -CFG.halfWidth; x <= CFG.halfWidth + 1e-9; x += 0.01) {
      const cl = Math.min(...near.map(({ d }) => Math.abs(d.x - x) - L.SIZE[d.k][0] - CFG.playerHalfW));
      if (cl >= 0) pass++;
      if (cl >= CFG.crowd.squeezeClear) free++;
    }
    res.push(`組${gi}：${(pass / 100).toFixed(2)}m`);
    assert.ok(pass >= 20, `組${gi}：体が通る位置の幅が 20cm 以上（${pass}cm）`);
    assert.strictEqual(free, 0, `組${gi}：減速なしで抜けられる位置は無い`);
  }
  rows.push(['v2.3 山場の横断面（中心が通れる位置の合計幅）', res.join(' ')]);
  assert.ok(r.minGapPlatform >= 1.0, '上手ボットの通過中、最も広い隙間 ≥ 1.0m（' + r.minGapPlatform.toFixed(2) + 'm）');
});
const runPair = o => [runBot(o), runBot(Object.assign({ logic: V22 }, o))];
test('v2.3：混雑モード ON の上手ボット（衝突0）は成功するが、v2.2 よりクリア時の残り時間が締まる', () => {
  const out = [];
  for (const [name, o] of [['上手・階段6回/秒', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' }],
    ['上手・階段8回/秒', { steer: 'plan', gate: 'good', stairsRate: 8, route: 'stairs' }],
    ['反応遅め（先読み0.8秒・判断0.2秒）', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', look: 0.8, replan: 0.2 }]]) {
    const [a, b] = runPair(o);
    assert.strictEqual(a.crowd, true, name + '：混雑モード ON');
    assert.ok(a.success && a.stats.collisions === 0, name + ' ' + fmt(a));
    const d = b.timeLeft - a.timeLeft;
    assert.ok(d >= 1.5, `${name}：v2.2 より 1.5秒以上締まる（差 ${d.toFixed(1)}秒）`);
    rows.push([`v2.3 混雑ON：${name}`, `${fmt(a)}（ホーム到着 残り${a.platformLeft}秒、すり抜け${a.stats.squeezes}回）／v2.2 は残り${b.timeLeft.toFixed(1)}秒 → ${d.toFixed(1)}秒締まる`]);
    out.push(d);
  }
});
test('v2.3：混雑モード ON でも、少しミスした人（衝突2〜3回・改札1回失敗）はまだ成功できる', () => {
  for (const [name, o] of [['衝突2回', { crashes: 2 }], ['衝突3回', { crashes: 3 }], ['改札1回失敗', { gate: { failFirst: 1 } }]]) {
    const r = runBot(Object.assign({ steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' }, o));
    assert.strictEqual(r.crowd, true, name);
    assert.ok(r.success, name + ' ' + fmt(r));
    rows.push([`v2.3 混雑ON：${name}・階段`, `${fmt(r)}（ホーム到着 残り${r.platformLeft}秒）`]);
  }
});
test('v2.3：残り30秒未満で上がったら v2.2 と完全に同じ（同じ操作・同じ乱数で結果が一致）', () => {
  const cases = [
    ['上手・エスカレーター', { steer: 'plan', gate: 'good', route: 'escalator' }],
    ['衝突5回・階段', { steer: 'plan', crashes: 5, gate: 'good', stairsRate: 6, route: 'stairs' }],
    ['衝突6回・階段', { steer: 'plan', crashes: 6, gate: 'good', stairsRate: 6, route: 'stairs' }],
    ['改札2回失敗・エスカレーター', { steer: 'plan', gate: { failFirst: 2 }, route: 'escalator' }],
  ];
  for (const [name, o] of cases) {
    const [a, b] = runPair(o);
    assert.strictEqual(a.crowd, false, name + '：OFF（到着 ' + a.platformLeft + '）');
    assert.strictEqual(fmt(a), fmt(b), name);
    assert.strictEqual(a.timeLeft, b.timeLeft, name);
    assert.strictEqual(a.s, b.s, name);
    rows.push([`v2.3 混雑OFF＝v2.2：${name}`, `${fmt(a)}（ホーム到着 残り${a.platformLeft}秒）`]);
  }
  // 上手な階段プレイでも、ホームに着いた時点で30秒未満なら OFF＝v2.2 と同一（制限時間を両方とも一時的に短くして再現）
  const keep = [CFG.timeLimit, V22.CFG.timeLimit];
  try {
    CFG.timeLimit = V22.CFG.timeLimit = 85;
    const [a, b] = runPair({ steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' });
    assert.strictEqual(a.crowd, false, '到着 ' + a.platformLeft);
    assert.strictEqual(fmt(a), fmt(b)); assert.strictEqual(a.timeLeft, b.timeLeft);
    rows.push(['v2.3 混雑OFF＝v2.2：上手・階段（制限85秒で試験的に30秒未満で到着）', `${fmt(a)}（ホーム到着 残り${a.platformLeft}秒）`]);
  } finally { [CFG.timeLimit, V22.CFG.timeLimit] = keep; }
  // OFF のときのホームの状態（人の位置・数）は v2.2 と同じ：追加の人は全員 off
  const { g } = toPlatform(25);
  assert.ok(crowdObs(g).every(o => o.off));
  assert.strictEqual(g.obs.filter(o => !o.off).length, V22.OBSTACLES.length);
});

// ---------------- タクシー代 ----------------
test('タクシー代＝9,800円＋残り距離×10円（10円単位）、成功時0円', () => {
  assert.strictEqual(L.taxiFare(0), 9800);
  assert.strictEqual(L.taxiFare(254), 12340);
  assert.strictEqual(L.taxiFare(1000), 19800);
  assert.strictEqual(L.yen(12340), '12,340円');
  const g = L.start(L.createGame()); sim(g, CFG.timeLimit + 5);
  assert.strictEqual(g.result.fare, L.taxiFare(g.result.remainM));
  assert.strictEqual(g.result.remainM, L.remainM(g));
});

// ---------------- バランス（ボット）----------------
test('上手なプレイ（衝突0・改札一発・階段6回/秒でよける）で残り10〜20秒で成功', () => {
  const r = bot('上手：衝突0・改札一発・階段6回/秒', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' });
  assert.ok(r.success && r.stats.collisions === 0 && r.stats.gateFails === 0, fmt(r));
  assert.ok(r.timeLeft >= 10 && r.timeLeft <= 20, fmt(r));
  const u = bot('階段だけ無警戒（よけない）・6回/秒', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', stairSteer: 'none' });
  assert.ok(u.stats.stairHits >= 1 && u.timeLeft < r.timeLeft - 2.5, fmt(u));
});
test('衝突2〜3回 or 改札1回失敗ならまだ成功できる', () => {
  for (const k of [2, 3]) {
    const r = bot(`衝突${k}回・階段6回/秒`, { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', crashes: k });
    assert.ok(r.success && r.stats.collisions === k, fmt(r));
  }
  const r = bot('改札1回失敗・階段6回/秒', { steer: 'plan', gate: { failFirst: 1 }, stairsRate: 6, route: 'stairs' });
  assert.ok(r.success && r.stats.gateFails === 1, fmt(r));
  const e = bot('上手・エスカレーター', { steer: 'plan', gate: 'good', route: 'escalator' });
  assert.ok(e.success, 'エスカレーターでも上手なら成功 ' + fmt(e));
});
test('衝突5回以上 or 改札2回失敗＋エスカレーター詰まりでは失敗しうる', () => {
  const c6 = bot('衝突6回・階段6回/秒', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', crashes: 6 });
  assert.ok(!c6.success, fmt(c6));
  const c5e = bot('衝突5回・エスカレーター', { steer: 'plan', gate: 'good', route: 'escalator', crashes: 5 });
  assert.ok(!c5e.success, fmt(c5e));
  bot('衝突5回・階段6回/秒（ぎりぎり）', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', crashes: 5 });
  const g2 = bot('改札2回失敗・エスカレーター', { steer: 'plan', gate: { failFirst: 2 }, route: 'escalator' });
  assert.ok(!g2.success, fmt(g2));
  const g2c = bot('改札2回失敗・衝突1回・エスカレーター', { steer: 'plan', gate: { failFirst: 2 }, route: 'escalator', crashes: 1 });
  assert.ok(!g2c.success, fmt(g2c));
});
test('無操作では絶対に成功しない（街で衝突を繰り返すか改札で止まる）', () => {
  // ※ 無操作は v2 の新しい障害物（寝転ぶ酔っ払い・キャッチなど）にも当たる
  const r = bot('無操作', { steer: 'none' });
  assert.ok(!r.success, fmt(r));
  assert.ok(r.stats.collisions >= 8 || r.s <= CFG.gate.s, fmt(r));
  // 改札まで運んでも無操作なら改札で止まる
  const g = toGate(); sim(g, 60);
  assert.strictEqual(g.sub === 'gate' || g.phase !== 'play', true);
});
test('画面をずっと連打し続けるだけ（ステアなし）では成功しない', () => {
  for (const rate of [5, 10, 20]) {
    const r = bot(`連打だけ ${rate}回/秒`, { steer: 'none', mashRate: rate, seed: rate });
    assert.ok(!r.success, fmt(r));
  }
});
test('完璧によけても改札で連打していたら成功しない（改札は連打で外れる）', () => {
  for (const seed of [1, 2, 3]) {
    const r = bot(`ステア完璧＋常時連打10回/秒 seed${seed}`, { steer: 'plan', mashRate: 10, route: 'stairs', seed });
    assert.ok(!r.success, fmt(r));
    assert.ok(r.s <= CFG.gate.s, '改札を抜けられない ' + fmt(r));
  }
});
const fixedRes = [];
test('同じ位置に居続けるだけ（左右どこでも）では成功しない（改札・階段は完璧でも）', () => {
  for (let x = -3; x <= 3.01; x += 0.5) {
    const r = runBot({ steer: 'fixed', fixedX: x, gate: 'good', stairsRate: 8, route: x < 0 ? 'stairs' : 'escalator' });
    fixedRes.push(`${x.toFixed(1)}:${r.s.toFixed(0)}m`);
    assert.ok(!r.success, `x=${x} ${fmt(r)}`);
    if (Math.abs(x) < 0.01) rows.push(['真ん中に居続ける（改札・階段は完璧）', fmt(r)]);
  }
});

rows.push(['居続ける位置:到達距離', fixedRes.join(' ')]);
console.log('\n--- 実測値 ---');
for (const [a, b] of rows) console.log(a + ' … ' + b);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
