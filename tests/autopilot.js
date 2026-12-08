// 画面テスト用の自動操縦（ブラウザ内で実行）。
// 操作はすべて本物と同じ __game.touchDown / touchMove / touchUp / tap を通す。時間は __game.tick で進める（実時間に頼らない）。
// planner.js（plannerPlan）を先に読み込んでおくこと。
(function () {
  const G = window.__game, L = G.logic;
  const ctl = { drag: null, replanT: 0, target: null, stairAcc: 0, gateTries: 0, lastGate: '' };
  function stage() { const el = document.getElementById('stage'); return { w: el.clientWidth, h: el.clientHeight }; }
  function steerTo(g, x) {
    const { w, h } = stage();
    if (!ctl.drag) { G.touchDown(w / 2, h * 0.7); ctl.drag = { x0: w / 2, px0: g.p.x }; }
    const px = ctl.drag.x0 + (x - ctl.drag.px0) / (L.CFG.halfWidth * 2) * (w * 0.55);
    G.touchMove(px, h * 0.7);
  }
  function release() { if (ctl.drag) { const { w, h } = stage(); G.touchUp(w / 2, h * 0.7); ctl.drag = null; } }

  // 階段：よけたい側の画面位置をタップする（本物の touchDown(x) を通す）
  function stairTap(g, wantX) {
    const { w, h } = stage();
    let sx = w / 2;
    if (wantX != null) sx = w / 2 + Math.max(-1, Math.min(1, (wantX - g.p.x) / L.CFG.stairs.tapSteer)) * w * 0.4;
    G.touchDown(sx, h * 0.6); G.touchUp(sx, h * 0.6);
  }
  // opts: { steer:'plan'|'none', crashes, gate:'good'|{failFirst}|'none', stairsRate, route, stairSteer:'plan'|'none' }
  // until: (state) => bool。maxSec 秒のゲーム内時間まで
  // 1コマぶんの操縦（時間は進めない）。__auto と告知動画（tools/promo、__game.step の前に呼ぶ）で共用する
  window.__autoControl = function (opts, dt) {
    const g = G.raw();
    {
      if (g.phase === 'play' && g.sub === 'run' && opts.steer === 'plan') {
        ctl.replanT -= dt;
        if (ctl.replanT <= 0) {
          ctl.replanT = 0.1;
          let tgt = null;
          if ((opts.crashes || 0) > g.stats.collisions && g.p.s > 40 && g.p.s < 500 && g.p.invuln <= 0) {
            // crashKind があればその種類（例 'tout'）に、無ければ人以外の障害物に当たりに行く
            const o = g.obs.find(o => !o.off && !o.hit && o.s > g.p.s + 3 && o.s < g.p.s + 25 && (opts.crashKind ? o.k === opts.crashKind : !L.PEOPLE[o.k]));
            if (o) tgt = o.x;
          }
          ctl.target = tgt != null ? tgt : plannerPlan(L, g, opts.route);
        }
        steerTo(g, ctl.target);
      } else {
        release();
      }
      if (g.phase === 'play' && g.sub === 'gate' && g.gate.state === 'ready') {
        if (ctl.lastGate !== 'ready') ctl.gateTries++;
        const armed = g.gate.t >= L.CFG.gate.armTime, p = g.gate.p;
        const ff = (opts.gate && opts.gate.failFirst) || 0;
        if (opts.gate === 'good' || (ff && ctl.gateTries > ff)) { if (armed && Math.abs(p - 0.5) < 0.04) G.tap(); }
        else if (ff) { if (g.gate.t > 0.6 && (p < 0.1 || p > 0.9)) G.tap(); }   // わざと外す（撮影のため少し待つ）
      }
      ctl.lastGate = g.gate.state;
      if (g.phase === 'play' && g.sub === 'climb' && g.route === 'stairs' && opts.steer === 'plan' && opts.stairSteer !== 'none') {
        ctl.replanT -= dt;
        if (ctl.replanT <= 0) { ctl.replanT = 0.1; ctl.target = plannerPlan(L, g, 'stairs', { stairsRate: opts.stairsRate }); }
      }
      if (g.phase === 'play' && g.sub === 'climb' && opts.stairsRate) {
        ctl.stairAcc += dt;
        while (ctl.stairAcc >= 1 / opts.stairsRate) {
          ctl.stairAcc -= 1 / opts.stairsRate;
          if (g.route === 'stairs') stairTap(g, opts.steer === 'plan' && opts.stairSteer !== 'none' ? ctl.target : null); else G.tap();
        }
      }
    }
  };
  window.__auto = function (opts, until, maxSec) {
    const dt = 1 / 60; let t = 0;
    const g = G.raw();
    while (t < (maxSec || 120)) {
      if (until && until(G.state(), g)) break;
      window.__autoControl(opts, dt);
      G.tick(dt); t += dt;
    }
    G.draw();
    return t;
  };
  window.__autoReset = function () { release(); Object.assign(ctl, { drag: null, replanT: 0, target: null, stairAcc: 0, gateTries: 0, lastGate: '' }); };
})();
