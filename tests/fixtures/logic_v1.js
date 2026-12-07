// 終電ダッシュ — 純ロジック（描画なし・Node でもブラウザでも動く）
// 座標：s = コース上の距離 m（0=解散場所、CFG.doorS=電車のドア）、x = 左右 m（左が負）
(function (root, factory) {
  const L = factory();
  if (typeof module === 'object' && module.exports) module.exports = L; else root.LTD = L;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- 調整値（README の表と一致させる） ----
  const CFG = {
    timeLimit: 90,          // 発車までの秒数
    runSpeed: 13.5,         // 全力疾走 m/s（常時）
    accel: 20,              // 停止→全力の加速 m/s^2
    gateDecel: 12,          // 改札前の自動減速 m/s^2
    latSpeed: 9,            // 左右移動の最大速度 m/s（ドラッグ追従）
    keyLatSpeed: 7,         // キーボード←→の左右速度 m/s
    halfWidth: 3.2,         // 走れる幅の半分 m
    playerHalfW: 0.32, playerHalfD: 0.3,
    fallTime: 2.7,          // 転倒〜起き上がり（この間は前進ゼロ）。再加速と合わせて実質約3秒ロス
    invulnTime: 0.8,        // 起き上がり直後の無敵
    substep: 1 / 120,
    townEnd: 540,           // 街パート終端＝改札
    gate: {
      s: 540, stopS: 539, snapFrom: 525,
      laneCenters: [-2.4, -1.2, 0, 1.2, 2.4],
      zoneMin: 0.40, zoneMax: 0.60,  // 成功ゾーン（バー全体=0..1）
      traverse: 0.65,       // マーカーが端から端まで動く秒数
      errorTime: 3.0,       // エラーで止まる秒数（その後バーが再び動く）
      openTime: 0.35,       // 成功→フラップが開くまで
      armTime: 0.3,         // バーが出てからこの秒数は「準備中」。ここで触ると早すぎエラー（連打対策）
    },
    forkS: 630,             // ここを通過した時の x で 階段(左)／エスカレーター(右) が決まる
    climb: { start: 660, len: 30, rise: 8 },
    stairs: { crawl: 0.5, stepLen: 0.8, stepSpeed: 9, maxQueue: 2 },
    esc: { speed: 2.2, jamAt: 9, jamTime: 3.5 },
    doorS: 900,
    boardTime: 1.8,         // 滑り込み演出
    departTime: 3.2,        // 発車演出
    taxi: { homeFare: 9800, perMeter: 10, round: 10 },
  };
  CFG.climbEnd = CFG.climb.start + CFG.climb.len;

  const SIZE = {
    pole: [0.18, 0.18], sign: [0.38, 0.3], trash: [0.55, 0.4], bike: [0.85, 0.25],
    drunk: [0.32, 0.3], thug: [0.38, 0.3], walker: [0.3, 0.3], commuter: [0.3, 0.3],
    pillar: [0.45, 0.45], bench: [0.9, 0.3], staff: [0.3, 0.3],
  };
  const PEOPLE = { drunk: 1, thug: 1, walker: 1, commuter: 1, staff: 1 };

  // ---- 固定コース（覚えて詰めるタイムアタック）----
  // A=横揺れ幅, w=角速度, ph=位相, vs=前後の歩き m/s, hw=横幅の半分（fence）
  const OBSTACLES = [
    // 街（0〜540m）
    { s: 45, k: 'sign', x: 0 },
    { s: 62, k: 'drunk', x: -1.4, A: 1.2, w: 1.6, ph: 0 },
    { s: 80, k: 'pole', x: 2.9 }, { s: 80, k: 'trash', x: -2.3 },
    { s: 96, k: 'bike', x: 1.0 },
    { s: 110, k: 'drunk', x: 1.0, A: 1.4, w: 1.3, ph: 1.5 },
    { s: 125, k: 'sign', x: -2.0 }, { s: 125, k: 'sign', x: 2.2 },
    { s: 141, k: 'thug', x: 0 },
    { s: 158, k: 'fence', x: -1.8, hw: 1.4 }, { s: 158, k: 'pole', x: 2.9 },
    { s: 172, k: 'drunk', x: 0.5, A: 1.6, w: 1.1, ph: 3.0 },
    { s: 186, k: 'trash', x: 1.8 }, { s: 188, k: 'sign', x: -1.0 },
    { s: 202, k: 'drunk', x: -1.6, A: 1.0, w: 1.7, ph: 0.6 }, { s: 204, k: 'drunk', x: 1.8, A: 0.8, w: 1.5, ph: 2.2 },
    { s: 220, k: 'sign', x: 0 },
    { s: 234, k: 'thug', x: -1.5 },
    { s: 249, k: 'bike', x: -0.6 }, { s: 249, k: 'pole', x: 2.9 },
    { s: 263, k: 'fence', x: 1.8, hw: 1.4 },
    { s: 274, k: 'drunk', x: -0.4, A: 1.8, w: 0.9, ph: 1.0, vs: 0.6 },
    { s: 291, k: 'thug', x: 1.5 }, { s: 291, k: 'sign', x: -2.6 },
    { s: 306, k: 'trash', x: 0 },
    { s: 320, k: 'drunk', x: -1.0, A: 1.4, w: 1.4, ph: 4.0 },
    { s: 333, k: 'bike', x: 1.6 }, { s: 335, k: 'pole', x: -2.9 },
    { s: 347, k: 'sign', x: -1.0 }, { s: 347, k: 'sign', x: 2.4 },
    { s: 362, k: 'thug', x: 0 },
    { s: 376, k: 'drunk', x: 2.0, A: 0.9, w: 1.8, ph: 0 }, { s: 377, k: 'drunk', x: -2.0, A: 0.9, w: 1.8, ph: 3.1 },
    { s: 392, k: 'fence', x: 0, hw: 1.2 },
    { s: 407, k: 'pole', x: -2.9 }, { s: 407, k: 'trash', x: 2.0 }, { s: 409, k: 'sign', x: -0.9 },
    { s: 423, k: 'thug', x: -1.2 },
    { s: 440, k: 'drunk', x: 0, A: 2.0, w: 1.2, ph: 2.0 },
    { s: 456, k: 'sign', x: 1.2 }, { s: 456, k: 'trash', x: -2.2 },
    { s: 471, k: 'bike', x: -1.4 }, { s: 473, k: 'pole', x: 2.9 },
    { s: 486, k: 'drunk', x: 1.0, A: 1.5, w: 1.5, ph: 5.0 },
    { s: 501, k: 'fence', x: -1.6, hw: 1.5 }, { s: 501, k: 'sign', x: 2.3 },
    { s: 515, k: 'thug', x: 0.5 },
    // 駅構内コンコース（540〜660m）
    { s: 563, k: 'walker', x: -0.8, A: 1.6, w: 0.8, ph: 0 },
    { s: 584, k: 'commuter', x: 1.5 },
    { s: 600, k: 'walker', x: 0.3, A: 1.8, w: 0.7, ph: 2.0 },
    { s: 614, k: 'pillar', x: -1.8 },
    // ホーム（690〜900m）
    { s: 714, k: 'commuter', x: 1.0 },
    { s: 734, k: 'walker', x: -1.2, A: 1.5, w: 0.8, ph: 1.0 },
    { s: 758, k: 'pillar', x: -2.0 }, { s: 760, k: 'commuter', x: 1.9 },
    { s: 783, k: 'walker', x: 0.5, A: 1.8, w: 0.7, ph: 3.0 },
    { s: 806, k: 'bench', x: -2.2 }, { s: 808, k: 'commuter', x: 1.6 },
    { s: 832, k: 'commuter', x: -0.5 }, { s: 834, k: 'commuter', x: 2.0 },
    { s: 857, k: 'walker', x: 0, A: 2.0, w: 0.9, ph: 0.5 },
    { s: 876, k: 'staff', x: 2.3 }, { s: 879, k: 'commuter', x: -1.9 },
  ];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function makeObstacleState() {
    return OBSTACLES.map((d, i) => {
      const sz = SIZE[d.k] || [0.4, 0.3];
      return { i, k: d.k, s: d.s, x: d.x, hw: d.hw || sz[0], hd: sz[1], hit: false, hitT: 0, active: false };
    });
  }

  function createGame() {
    return {
      phase: 'title', sub: 'run', t: 0, timeLeft: CFG.timeLimit, anim: 0,
      p: { s: 0, x: 0, y: 0, v: 0, invuln: 0, fallT: 0, hitIdx: -1, sideX: 0, fallX: 0 },
      input: { targetX: null, keyDir: 0 },
      obs: makeObstacleState(),
      gate: { state: 'idle', p: 0, dir: 1, t: 0, errT: 0, openT: 0, passed: false },
      route: null, climb: { c: 0, target: 0, jamLeft: CFG.esc.jamTime },
      stats: { collisions: 0, gateFails: 0, taps: 0, stairTaps: 0 },
      endT: 0, result: null, events: [],
    };
  }

  function emit(g, type, data) { g.events.push(Object.assign({ type, t: g.t }, data || {})); }

  function start(g) {
    const fresh = createGame();
    for (const k of Object.keys(fresh)) g[k] = fresh[k];
    g.phase = 'play'; g.sub = 'run';
    emit(g, 'start');
    return g;
  }

  // ---- 入力（ブラウザの操作も Node のボットも同じ関数を通す） ----
  function setTargetX(g, x) { g.input.targetX = (x == null) ? null : clamp(x, -CFG.halfWidth, CFG.halfWidth); }
  function setKeyDir(g, d) { g.input.keyDir = d; if (d) g.input.targetX = null; }
  // タップ：改札のICタッチ／階段の一歩。それ以外の場面では何も起きない
  function tap(g, rng) {
    if (g.phase !== 'play') return null;
    g.stats.taps++;
    if (g.sub === 'gate' && g.gate.state === 'ready') {
      const early = g.gate.t < CFG.gate.armTime;
      const ok = !early && g.gate.p >= CFG.gate.zoneMin && g.gate.p <= CFG.gate.zoneMax;
      g.gate.reason = ok ? '' : (early ? 'early' : 'miss');
      if (ok) { g.gate.state = 'open'; g.gate.openT = 0; emit(g, 'gateOk', { p: g.gate.p }); }
      else { g.gate.state = 'error'; g.gate.errT = 0; g.stats.gateFails++; emit(g, 'gateNg', { p: g.gate.p, reason: g.gate.reason }); }
      return ok ? 'gateOk' : 'gateNg';
    }
    if (g.sub === 'climb' && g.route === 'stairs') {
      const st = CFG.stairs;
      g.climb.target = Math.min(g.climb.target + st.stepLen, g.climb.c + st.stepLen * st.maxQueue);
      g.stats.stairTaps++;
      emit(g, 'step');
      return 'step';
    }
    return null;
  }

  function resetGateBar(g, rng) {
    const r = rng || Math.random;
    g.gate.state = 'ready'; g.gate.t = 0;
    g.gate.p = r();                    // 開始位置はランダム：連打（最初の一打）では安定して成功しない
    g.gate.dir = r() < 0.5 ? -1 : 1;
  }

  // ---- 区間・境界 ----
  function laneBounds(g) {
    const s = g.p.s, hw = CFG.halfWidth;
    if (g.route && s >= CFG.forkS && s < CFG.climbEnd) {
      return g.route === 'stairs' ? [-hw, -0.45] : [0.45, hw];
    }
    return [-hw, hw];
  }

  function areaOf(g) {
    if (g.sub === 'gate') return '改札';
    if (g.sub === 'climb') return g.route === 'stairs' ? '階段' : 'エスカレーター';
    const s = g.p.s;
    if (s < CFG.gate.snapFrom) return '街';
    if (s < CFG.gate.s) return '改札';
    if (s < CFG.climb.start) return '駅構内';
    if (s < CFG.climbEnd) return g.route === 'stairs' ? '階段' : 'エスカレーター';
    return 'ホーム';
  }

  // ---- 障害物の動き（ゲーム内時刻 t のみに依存。チンピラだけプレイヤーに寄ってくる） ----
  function updateObstacles(g, h) {
    const t = g.t, p = g.p, hw = CFG.halfWidth;
    for (const o of g.obs) {
      const d = OBSTACLES[o.i];
      if (o.hit) { o.hitT += h; continue; }
      if (d.s > p.s + 80 || d.s < p.s - 20) { if (o.k !== 'thug') continue; }
      if (o.k === 'drunk' || o.k === 'walker') {
        o.x = clamp(d.x + d.A * Math.sin(d.w * t + d.ph), -hw + 0.3, hw - 0.3);
        if (d.vs) o.s = d.s + d.vs * t;
      } else if (o.k === 'thug') {
        const ahead = o.s - p.s;
        o.active = g.sub !== 'climb' && ahead > 0 && ahead < 22;
        if (o.active) {
          const dx = p.x - o.x, mv = 2.4 * h;
          o.x = clamp(o.x + clamp(dx, -mv, mv), Math.max(-hw + 0.4, d.x - 2.4), Math.min(hw - 0.4, d.x + 2.4));
        }
      }
    }
  }

  function overlap(o, p) {
    return Math.abs(o.x - p.x) < o.hw + CFG.playerHalfW && Math.abs(o.s - p.s) < o.hd + CFG.playerHalfD;
  }

  function checkCollision(g) {
    if (g.p.invuln > 0) return;
    for (const o of g.obs) {
      if (o.hit || Math.abs(o.s - g.p.s) > 3) continue;
      if (overlap(o, g.p)) {
        o.hit = true; o.hitT = 0;
        const p = g.p;
        p.v = 0; p.fallT = 0; p.hitIdx = o.i; p.fallX = p.x;
        // 起き上がったら障害物の脇へよける（同じ物にまた当たらない）
        const gap = o.hw + CFG.playerHalfW + 0.15;
        const [lo, hi] = laneBounds(g);
        const cands = [o.x - gap, o.x + gap].filter(v => v >= lo && v <= hi);
        p.sideX = cands.length ? cands.reduce((a, b) => Math.abs(a - p.x) <= Math.abs(b - p.x) ? a : b) : clamp(p.x, lo, hi);
        g.sub = 'fall';
        g.stats.collisions++;
        emit(g, 'hit', { kind: o.k, idx: o.i, s: p.s });
        return;
      }
    }
  }

  function lateral(g, h) {
    const p = g.p, inp = g.input;
    const [lo, hi] = laneBounds(g);
    let tx = null;
    if (!g.gate.passed && p.s >= CFG.gate.snapFrom) {
      tx = CFG.gate.laneCenters.reduce((a, b) => Math.abs(a - p.x) <= Math.abs(b - p.x) ? a : b);
    } else if (inp.keyDir) {
      p.x += inp.keyDir * CFG.keyLatSpeed * h;
    } else if (inp.targetX != null) {
      tx = inp.targetX;
    }
    if (tx != null) { const mv = CFG.latSpeed * h; p.x += clamp(tx - p.x, -mv, mv); }
    p.x = clamp(p.x, lo, hi);
  }

  function stepOnce(g, h, rng) {
    g.t += h;
    g.timeLeft -= h;
    if (g.timeLeft <= 0) {
      g.timeLeft = 0; g.phase = 'depart'; g.endT = 0;
      g.result = { success: false, remainM: remainM(g), fare: taxiFare(remainM(g)), area: areaOf(g) };
      emit(g, 'depart', { area: g.result.area });
      return;
    }
    updateObstacles(g, h);
    const p = g.p;
    if (p.invuln > 0) p.invuln -= h;

    if (g.sub === 'run') {
      lateral(g, h);
      let vmax = CFG.runSpeed;
      if (!g.gate.passed && p.s >= CFG.gate.stopS - 20) {
        vmax = Math.min(vmax, Math.sqrt(2 * CFG.gateDecel * Math.max(0, CFG.gate.stopS - p.s)) + 0.3);
      }
      p.v = Math.min(p.v + CFG.accel * h, vmax);
      const prevS = p.s;
      p.s += p.v * h;
      if (!g.gate.passed && p.s >= CFG.gate.stopS) {
        p.s = CFG.gate.stopS; p.v = 0; g.sub = 'gate';
        resetGateBar(g, rng);
        emit(g, 'gateReady');
        return;
      }
      if (!g.route && prevS < CFG.forkS && p.s >= CFG.forkS) {
        g.route = p.x < 0 ? 'stairs' : 'escalator';
        emit(g, 'route', { route: g.route });
      }
      if (p.s >= CFG.climb.start && p.s < CFG.climbEnd) {
        p.s = CFG.climb.start; p.v = 0; g.sub = 'climb';
        g.climb = { c: 0, target: 0, jamLeft: CFG.esc.jamTime };
        emit(g, 'climb', { route: g.route });
        return;
      }
      if (p.s >= CFG.doorS - 0.3) {
        p.s = CFG.doorS; g.phase = 'board'; g.endT = 0;
        g.result = { success: true, timeLeft: g.timeLeft, timeDisp: dispTime(g.timeLeft), remainM: 0, fare: 0 };
        emit(g, 'board', { timeLeft: g.timeLeft });
        return;
      }
      checkCollision(g);
    } else if (g.sub === 'fall') {
      p.fallT += h;
      const k = clamp((p.fallT - (CFG.fallTime - 0.6)) / 0.5, 0, 1);
      p.x = p.fallX + (p.sideX - p.fallX) * k;
      if (p.fallT >= CFG.fallTime) { p.x = p.sideX; g.sub = 'run'; p.invuln = CFG.invulnTime; emit(g, 'getup'); }
    } else if (g.sub === 'gate') {
      const gt = g.gate;
      if (gt.state === 'ready') {
        gt.t += h;
        gt.p += gt.dir * h / CFG.gate.traverse;
        if (gt.p > 1) { gt.p = 2 - gt.p; gt.dir = -1; }
        if (gt.p < 0) { gt.p = -gt.p; gt.dir = 1; }
      } else if (gt.state === 'error') {
        gt.errT += h;
        if (gt.errT >= CFG.gate.errorTime) { resetGateBar(g, rng); emit(g, 'gateRetry'); }
      } else if (gt.state === 'open') {
        gt.openT += h;
        if (gt.openT >= CFG.gate.openTime) { gt.passed = true; gt.state = 'passed'; g.sub = 'run'; emit(g, 'gatePass'); }
      }
    } else if (g.sub === 'climb') {
      const c = g.climb, L = CFG.climb.len;
      // 位置合わせ：階段は左側、エスカレーターは右側の中央へ
      const cx = g.route === 'stairs' ? -1.6 : 1.6;
      p.x += clamp(cx - p.x, -4 * h, 4 * h);
      if (g.route === 'stairs') {
        const st = CFG.stairs;
        if (c.target > c.c) c.c = Math.min(c.target, c.c + st.stepSpeed * h);
        c.c += st.crawl * h;
        if (c.target < c.c) c.target = c.c;
      } else {
        const e = CFG.esc;
        if (c.c >= e.jamAt && c.jamLeft > 0) {
          if (c.jamLeft === e.jamTime) emit(g, 'jam');
          c.jamLeft -= h; c.c = e.jamAt;
          if (c.jamLeft <= 0) emit(g, 'jamEnd');
        } else c.c += e.speed * h;
      }
      c.c = Math.min(c.c, L);
      p.s = CFG.climb.start + c.c;
      p.y = CFG.climb.rise * c.c / L;
      if (c.c >= L) { p.s = CFG.climbEnd; p.y = CFG.climb.rise; p.v = CFG.runSpeed * 0.4; g.sub = 'run'; emit(g, 'platform'); }
    }
  }

  function update(g, dt, rng) {
    g.anim += dt;
    if (g.phase === 'play') {
      let left = dt;
      while (left > 1e-9 && g.phase === 'play') {
        const h = Math.min(CFG.substep, left);
        stepOnce(g, h, rng);
        left -= h;
      }
    } else if (g.phase === 'board' || g.phase === 'depart') {
      g.endT += dt;
      if (g.phase === 'board') { g.p.s = CFG.doorS; }
      const lim = g.phase === 'board' ? CFG.boardTime : CFG.departTime;
      if (g.endT >= lim) { g.phase = 'result'; emit(g, 'result', { success: g.result.success }); }
    }
  }

  // ---- 表示用の丸め（判定と表示をそろえる） ----
  // 残り時間は 0.1 秒単位の切り上げ表示：0.0 と出た瞬間＝発車（表示と判定が一致）
  function dispTime(t) { return (Math.ceil(t * 10 - 1e-6) / 10).toFixed(1); }
  function remainM(g) { return Math.max(0, Math.ceil(CFG.doorS - g.p.s - 1e-6)); }
  // タクシー代：自宅までの深夜料金（固定）＋ 駅までの残り距離 1m あたり 10円（10円単位）
  function taxiFare(m) {
    const t = CFG.taxi;
    return Math.round((t.homeFare + Math.max(0, m) * t.perMeter) / t.round) * t.round;
  }
  function yen(n) { return n.toLocaleString('ja-JP') + '円'; }

  return {
    CFG, OBSTACLES, SIZE, PEOPLE, createGame, start, update, tap, setTargetX, setKeyDir,
    areaOf, laneBounds, remainM, taxiFare, dispTime, yen, clamp,
  };
});
