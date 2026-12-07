// v2.3 混雑モードのバランス計測（調整用。npm test には含めない）：node tests/measure_crowd.js
const L = require('../src/logic.js');
const V22 = require('./fixtures/logic_v22.js');
const { runBot } = require('./bots.js');

const fmt = r => `${r.success ? '成功' : '失敗'} 残り${r.timeLeft.toFixed(1)}秒 到達${r.s.toFixed(0)}m 衝突${r.stats.collisions} すり抜け${r.stats.squeezes || 0}回/${(r.stats.squeezeT || 0).toFixed(2)}秒 ホーム到着時${r.platformLeft} 混雑${r.crowd ? 'ON' : 'OFF'} 最小隙間${isFinite(r.minGapPlatform) ? r.minGapPlatform.toFixed(2) : '-'}`;
const cases = [
  ['上手・階段6/秒', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs' }],
  ['上手・階段8/秒', { steer: 'plan', gate: 'good', stairsRate: 8, route: 'stairs' }],
  ['反応遅め（先読み0.8・判断0.2）', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', look: 0.8, replan: 0.2 }],
  ['改札1回失敗・階段', { steer: 'plan', gate: { failFirst: 1 }, stairsRate: 6, route: 'stairs' }],
  ['衝突2回・階段', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', crashes: 2 }],
  ['衝突3回・階段', { steer: 'plan', gate: 'good', stairsRate: 6, route: 'stairs', crashes: 3 }],
];
for (const [name, o] of cases) {
  const a = runBot(o), b = runBot(Object.assign({ logic: V22 }, o));
  console.log(name.padEnd(24), '\n  v2.3:', fmt(a), '\n  v2.2:', `残り${b.timeLeft.toFixed(1)}秒`);
  const hits = a.events.filter(e => e.type === 'hit' && e.s > L.CFG.climbEnd).map(e => `${e.kind}@${e.s.toFixed(0)}`);
  const sq = a.events.filter(e => e.type === 'squeeze').map(e => e.s.toFixed(0));
  if (hits.length) console.log('  ホームで衝突:', hits.join(' '));
  if (sq.length) console.log('  すり抜け位置:', sq.join(' '));
}

// 人どうしの重なり（プレイヤーの前方 0〜90m に見えている間）
{
  // ホーム部分だけ混雑 ON の状態をつくり、全力で直進したときの時間で人を動かす（当たり判定は無敵で止める）
  const h = L.start(L.createGame());
  h.p.s = L.CFG.climbEnd; h.gate.passed = true; h.route = 'stairs'; h.timeLeft = 40; h.t = 57; h.crowdPending = true;
  for (const o of h.obs) if (!o.crowd && o.s < L.CFG.climbEnd) o.hit = true;
  L.update(h, 1 / 120, Math.random);
  const bad = new Set();
  let n = 0;
  while (h.p.s < 990 && n++ < 6000) {
    // 衝突させないよう、人の当たり判定は止めて時間だけ進める
    h.p.invuln = 1;
    L.update(h, 1 / 60, Math.random);
    const vis = h.obs.filter(o => !o.off && !o.hit && L.PEOPLE[o.k] && o.s > h.p.s && o.s < h.p.s + 90);
    for (let a = 0; a < vis.length; a++) for (let b = a + 1; b < vis.length; b++) {
      const A = vis[a], B = vis[b];
      if (Math.abs(A.x - B.x) < A.hw + B.hw - 0.05 && Math.abs(A.s - B.s) < A.hd + B.hd - 0.05) bad.add(`${A.k}${A.i}(${L.DEFS[A.i].s})×${B.k}${B.i}(${L.DEFS[B.i].s}) @${h.p.s.toFixed(0)}`);
    }
  }
  console.log('人どうしの重なり:', bad.size ? [...bad].join('\n  ') : 'なし');
}
