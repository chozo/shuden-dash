// 先読みでよける操縦（Node のボットと画面テストの両方で使う）。
// ゲーム状態の複製に対して本物の update を回し、候補の x ごとに先読み時間内に当たるかを調べる。
// 返すのは「狙う x」だけ。実際の操作は setTargetX / touchMove / tap(steer) を通す。
// v2.3：混雑モード（g.crowd）では、すり抜けで減速する時間もコストに入れる（なるべく大きく避ける）。
// opts: { look: 先読み秒（既定1.2）, stairsRate: 階段で何回/秒タップするか（階段の先読みで使う） }
function plannerPlan(L, g, pref, opts) {
  opts = opts || {};
  const look = opts.look || 1.2;
  const clone = o => JSON.parse(JSON.stringify(o));
  const p = g.p;
  const stairs = g.sub === 'climb' && g.route === 'stairs';
  const bounds = L.laneBounds(g);
  let best = p.x, bestCost = Infinity;
  const step = stairs ? 0.25 : 0.4;
  for (let cx = -3.2; cx <= 3.21; cx += step) {
    if (cx < bounds[0] - 0.01 || cx > bounds[1] + 0.01) continue;
    let cost = 0.3 * Math.abs(cx - p.x);
    if (pref && !g.route && p.s > L.CFG.forkS - 40) {
      if ((pref === 'stairs' && cx >= -0.4) || (pref === 'escalator' && cx <= 0.4)) cost += 50;
    }
    const c = clone(g); c.events = [];
    L.setTargetX(c, cx);
    const n0 = c.stats.collisions, q0 = c.stats.squeezeT || 0;
    let tt = 0, acc = 0;
    const rate = stairs ? (opts.stairsRate || 0) : 0;
    while (tt < look && c.phase === 'play' && (c.sub === 'run' || (stairs && c.sub === 'climb'))) {
      if (rate) { acc += 1 / 30; while (acc >= 1 / rate) { acc -= 1 / rate; L.tap(c, Math.random); } L.setTargetX(c, cx); }
      L.update(c, 1 / 30, Math.random); tt += 1 / 30;
      if (c.stats.collisions > n0) { cost += 100 + (look - tt) * 80; break; }
    }
    // v2.3：混雑モードでは、人の間をすり抜けて減速する時間も避ける（通常モードでは squeezeT は常に 0 なので v2.2 と同じ判断）
    if (g.crowd) cost += ((c.stats.squeezeT || 0) - q0) * 20;
    if (cost < bestCost) { bestCost = cost; best = cx; }
  }
  return best;
}
if (typeof module === 'object' && module.exports) module.exports = { plannerPlan };
