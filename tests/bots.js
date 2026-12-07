// ボット（Node）：本物と同じ入力関数（setTargetX / tap）だけでゲームを操作する
const L = require('../src/logic.js');

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const { plannerPlan } = require('./planner.js');
const plan = (g, pref, o) => plannerPlan(L, g, pref, o);

// いまの横断面（プレイヤーの前後1m）で、走れる幅のうち最も広い隙間（m）
function widestGap(g) {
  const [lo, hi] = L.laneBounds(g);
  const iv = [];
  for (const o of g.obs) {
    if (o.off || o.hit || Math.abs(o.s - g.p.s) > o.hd + 1.0) continue;
    iv.push([o.x - o.hw, o.x + o.hw]);
  }
  iv.sort((a, b) => a[0] - b[0]);
  let cur = lo, best = 0;
  for (const [a, b] of iv) { if (a > cur) best = Math.max(best, Math.min(a, hi) - cur); cur = Math.max(cur, b); }
  best = Math.max(best, hi - cur);
  return best;
}

/**
 * opts:
 *  steer: 'plan' | 'fixed' | 'none'   fixedX
 *  crashes: 意図的に当たる回数（plan のときのみ）
 *  gate: 'good' | 'none' | 'mash' | { failFirst: n }
 *  stairsRate: 階段で 1秒あたり何回タップするか（0=無操作）
 *  mashRate: 常時この頻度でタップし続ける（連打戦略）
 *  route: 'stairs' | 'escalator'
 *  stairSteer: 'plan'（既定・降りてくる人をよける）| 'none'（階段では左右に動かない＝無警戒）
 *  look: 先読み秒（既定1.2。人間らしく短くするなら 0.8 など）／replan: 判断の間隔（既定0.1秒）
 *  seed
 */
function runBot(opts = {}) {
  const LL = opts.logic || L;   // 前後比較のため別のロジック（例：v2 のロジック）でも回せる
  const rng = mulberry32(opts.seed ?? 1);
  const g = LL.createGame();
  LL.start(g);
  const dt = 1 / 60;
  let replanT = 0, stairAcc = 0, mashAcc = 0, gateTries = 0, lastGateState = '';
  const events = [];
  let minGapConcourse = Infinity, minGapPlatform = Infinity;
  const popts = { look: opts.look, stairsRate: opts.stairsRate };
  let guard = 0;
  while (g.phase !== 'result' && guard++ < 60 * 200) {
    // ---- 操作 ----
    if (opts.mashRate) {
      mashAcc += dt;
      while (mashAcc >= 1 / opts.mashRate) { mashAcc -= 1 / opts.mashRate; LL.tap(g, rng); }
    }
    if (g.phase === 'play' && g.sub === 'run') {
      if (opts.steer === 'plan') {
        replanT -= dt;
        if (replanT <= 0) {
          replanT = opts.replan || 0.1;
          let target = null;
          if ((opts.crashes || 0) > g.stats.collisions && g.p.s > 40 && g.p.s < 500 && g.p.invuln <= 0) {
            const tgt = g.obs.find(o => !o.off && !o.hit && o.s > g.p.s + 3 && o.s < g.p.s + 25 && !LL.PEOPLE[o.k]);
            if (tgt) target = tgt.x;
          }
          LL.setTargetX(g, target != null ? target : plannerPlan(LL, g, opts.route, popts));
        }
      } else if (opts.steer === 'fixed') {
        LL.setTargetX(g, opts.fixedX);
      }
    }
    if (g.phase === 'play' && g.sub === 'gate' && g.gate.state === 'ready') {
      if (lastGateState !== 'ready') gateTries++;
      const gp = g.gate.p;
      const armed = g.gate.t >= LL.CFG.gate.armTime;
      const failFirst = opts.gate && opts.gate.failFirst || 0;
      if (opts.gate === 'good' || (failFirst && gateTries > failFirst)) {
        if (armed && Math.abs(gp - 0.5) < 0.04) LL.tap(g, rng);
      } else if (failFirst) {
        if (armed && (gp < 0.1 || gp > 0.9)) LL.tap(g, rng);
      }
    }
    lastGateState = g.gate.state;
    if (g.phase === 'play' && g.sub === 'climb' && g.route === 'stairs' && opts.steer === 'plan' && opts.stairSteer !== 'none') {
      replanT -= dt;
      if (replanT <= 0) { replanT = opts.replan || 0.1; LL.setTargetX(g, plannerPlan(LL, g, opts.route, popts)); }
    }
    if (g.phase === 'play' && g.sub === 'climb' && opts.stairsRate) {
      stairAcc += dt;
      while (stairAcc >= 1 / opts.stairsRate) { stairAcc -= 1 / opts.stairsRate; LL.tap(g, rng); }
    }
    if (g.phase === 'play' && g.sub === 'run' && g.gate.passed && g.p.s < LL.CFG.climb.start) minGapConcourse = Math.min(minGapConcourse, widestGap(g));
    if (g.phase === 'play' && g.sub === 'run' && g.crowd && g.p.s > LL.CFG.climbEnd) minGapPlatform = Math.min(minGapPlatform, widestGap(g));
    // ---- 進める ----
    LL.update(g, dt, rng);
    for (const e of g.events) events.push(e);
    g.events = [];
  }
  const t = type => events.find(e => e.type === type);
  return {
    success: !!(g.result && g.result.success), result: g.result, stats: g.stats, route: g.route,
    timeLeft: g.timeLeft, s: g.p.s, events, minGapConcourse, minGapPlatform, crowd: g.crowd, crowdDisp: g.crowdDisp,
    platformLeft: (() => { const e = events.find(e => e.type === 'crowd'); return e ? e.timeDisp : null; })(),
    tGate: t('gateReady') && t('gateReady').t, tGatePass: t('gatePass') && t('gatePass').t,
    tClimb: t('climb') && t('climb').t, tPlatform: t('platform') && t('platform').t,
  };
}

module.exports = { runBot, mulberry32, plan, widestGap };
