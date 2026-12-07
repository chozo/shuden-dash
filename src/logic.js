// 終電ダッシュ — 純ロジック（描画なし・Node でもブラウザでも動く）
// 座標：s = コース上の距離 m（0=解散場所、CFG.doorS=電車のドア）、x = 左右 m（左が負）
(function (root, factory) {
  const L = factory();
  if (typeof module === 'object' && module.exports) module.exports = L; else root.LTD = L;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- 調整値（README / SPEC_v2 の表と一致させる） ----
  const CFG = {
    timeLimit: 97,          // 発車までの秒数（v1: 90。ホーム +100m ぶん延ばした）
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
    wakeDist: 60,           // 前後に歩く人は、プレイヤーがこの距離まで近づいてから歩き出す（固定コースの再現性のため）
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
    stairs: {
      crawl: 0.5, stepLen: 0.8, stepSpeed: 9, maxQueue: 2,
      xMin: -3.0, xMax: -0.5,          // 階段で左右に動ける範囲
      tapSteer: 1.4,                   // 階段：画面の端をタップすると、その側へ最大この距離よける
      // 降りてくる人：階段に入った瞬間を τ=0 として c = c0 − v·τ（c は階段の下からの距離 m）。c が 0〜30 の間だけ当たる
      down: [
        { c0: 14, x: -1.6, v: 1.8 },
        { c0: 23, x: -2.6, v: 1.6 },
        { c0: 31, x: -0.9, v: 2.0 }, { c0: 31.5, x: -2.6, v: 2.0 },   // 2人並び：間をすり抜ける
        { c0: 38, x: -1.7, v: 1.8 },
        { c0: 46, x: -2.4, v: 1.6 }, { c0: 47, x: -1.0, v: 1.6 },
      ],
      downHalfW: 0.3, downHalfD: 0.3,
      fallExtra: 0.3,                  // 階段の転倒は再加速が無いぶん 0.3 秒長く倒れる（ロスを約3秒にそろえる）
    },
    esc: { speed: 2.2, jamAt: 9, jamTime: 3.5 },
    tout: { range: 15, lat: 2.8, reach: 2.0, fwd: 1.5, step: 2.0 },   // キャッチ：15m以内で寄ってくる
    thug: { range: 22, lat: 2.4, reach: 2.4 },
    platformS: 690,
    // 停車中の電車の最後尾（v2: 910 → v2.1: 996 → v2.2: 976）。
    // v2.2：編成の端の1両目（976–996m）は女性専用車両。目標ドア 1000m は「2両目の、歩いてきて最初に着く扉」。
    // 扉は車両の端から carLen/2 − 6 = 4m なので、trainRearS = doorS − carLen − 4
    trainRearS: 976,
    trainCars: 8, carLen: 20,
    doorS: 1000,            // 目標の乗車位置（v1: 900）
    boardTime: 2.2,         // 滑り込み演出（開いた扉に飛び込む→全扉が閉まる）
    departTime: 3.2,        // 発車演出
    taxi: { homeFare: 9800, perMeter: 10, round: 10 },
    // v2.3：混雑モード。階段／エスカレーターを登りきってホームに上がったフレームの残り時間（HUD と同じ dispTime の値）が
    // minLeft 秒以上なら、ホームの先（入った時点の視界 viewAhead m より奥）に人を追加する。判定はその1回だけ
    crowd: {
      minLeft: 30,
      viewAhead: 130,       // ホームに入った時点で見えている範囲（描画の打ち切り距離と同じ）。追加の人はこれより奥にだけ置く
      squeezeClear: 0.35,   // 追加の人と横の余裕がこれ未満のまま並ぶ＝人の間をすり抜け（肩をすぼめて減速）
      squeezeDepth: 0.4,    // 前後方向：人の前後この距離（体の奥行きに加えて）が「並んでいる」範囲
      squeezeSpeed: 3.5,    // すり抜け中の最高速度 m/s（全力 13.5）。「すみません、通ります…」
    },
  };
  CFG.climbEnd = CFG.climb.start + CFG.climb.len;
  // 電車のドア位置（各車両 3 ドア：車両中心 −6 / 0 / +6 m）
  CFG.doorList = [];
  for (let i = 0; i < CFG.trainCars; i++) for (const dz of [-6, 0, 6]) CFG.doorList.push(CFG.trainRearS + i * CFG.carLen + CFG.carLen / 2 + dz);
  // v2.2：1両目＝女性専用車両（乗れない）。ゴール＝2両目の最初の扉（doorList[3]）
  CFG.goalDoorIdx = 3;
  CFG.ladies = {
    from: CFG.trainRearS, to: CFG.trainRearS + CFG.carLen,   // 女性専用車両の車体の範囲（976–996m）
    doors: CFG.doorList.slice(0, 3),                          // 開いているが乗れない扉（980/986/992m）
    seeS: CFG.trainRearS - 24,      // 心情表示①「女性専用車両…！」を出し始める位置（952m：車体の端と大きな表示が正面に見えるころ）
    doorsS: CFG.doorList[0] - 2,    // 心情表示②「開いてるのに乗れない…」（978m：最初の開いた扉の前）
    lostFrom: CFG.trainRearS - 1,   // ここから先（ゴールの手前）で時間切れ＝「電車には着いたのに…」
  };
  if (Math.abs(CFG.doorList[CFG.goalDoorIdx] - CFG.doorS) > 1e-9) throw new Error('目標ドアは2両目の最初の扉に置く（trainRearS を確認）');
  if (!CFG.ladies.doors.every(s => s >= CFG.ladies.from && s < CFG.ladies.to && s < CFG.doorS)) throw new Error('女性専用車両の扉はゴールの手前・1両目の中');

  const SIZE = {
    pole: [0.18, 0.18], sign: [0.38, 0.3], trash: [0.55, 0.4], bike: [0.85, 0.25],
    drunk: [0.32, 0.3], thug: [0.38, 0.3], walker: [0.3, 0.3], commuter: [0.3, 0.3],
    liner: [0.3, 0.3], oncoming: [0.3, 0.3],
    pillar: [0.45, 0.45], bench: [0.9, 0.3], staff: [0.3, 0.3],
    sleeper: [0.95, 0.35],  // 寝転ぶ酔っ払い：横に長く低い
    vomit: [0.55, 0.6],     // 吐いている人：うずくまる人＋手前の跡（道の端）
    tout: [0.34, 0.3],      // キャッチ
    // v2.3（混雑モードだけ）
    trio: [0.3, 0.3],       // 同じ方向にゆっくり歩く3人組の1人
    phone: [0.3, 0.3],      // 立ち止まってスマホを見る人
    crosser: [0.3, 0.3],    // ホームを横切る人
    drifter: [0.3, 0.3],    // ふらっと進路に入ってくる人
  };
  const PEOPLE = { drunk: 1, thug: 1, walker: 1, commuter: 1, staff: 1, liner: 1, oncoming: 1, sleeper: 1, vomit: 1, tout: 1, trio: 1, phone: 1, crosser: 1, drifter: 1 };
  const MOVERS = { drunk: 1, walker: 1, liner: 1, oncoming: 1, trio: 1 };

  // ---- 固定コース（覚えて詰めるタイムアタック）----
  // A=横揺れ幅, w=角速度, ph=位相, vs=前後の歩き m/s（+は奥へ、−はこちらへ）, hw=横幅の半分
  const OBSTACLES = [
    // 街（0〜540m）
    { s: 45, k: 'sign', x: 0 },
    { s: 62, k: 'drunk', x: -1.4, A: 1.2, w: 1.6, ph: 0 },
    { s: 76, k: 'vomit', x: 2.65 },
    { s: 82, k: 'trash', x: -2.3 },
    { s: 96, k: 'bike', x: 1.0 },
    { s: 110, k: 'drunk', x: 1.0, A: 1.4, w: 1.3, ph: 1.5 },
    { s: 125, k: 'sign', x: -2.0 }, { s: 125, k: 'sign', x: 2.2 },
    { s: 141, k: 'thug', x: 0 },
    { s: 158, k: 'fence', x: -1.8, hw: 1.4 }, { s: 158, k: 'pole', x: 2.9 },
    { s: 173, k: 'sleeper', x: 1.1 },
    { s: 188, k: 'vomit', x: -2.65 }, { s: 189, k: 'sign', x: 1.0 },
    { s: 202, k: 'drunk', x: -1.6, A: 1.0, w: 1.7, ph: 0.6 }, { s: 204, k: 'drunk', x: 1.8, A: 0.8, w: 1.5, ph: 2.2 },
    { s: 220, k: 'sleeper', x: -0.2 },
    { s: 236, k: 'thug', x: -1.5 },
    { s: 250, k: 'bike', x: -0.6 }, { s: 250, k: 'pole', x: 2.9 },
    { s: 264, k: 'fence', x: 1.8, hw: 1.4 },
    { s: 276, k: 'drunk', x: -0.4, A: 1.8, w: 0.9, ph: 1.0, vs: 0.6 },
    { s: 290, k: 'tout', x: -2.6 },
    { s: 300, k: 'thug', x: 1.5 },
    { s: 312, k: 'trash', x: 0 },
    { s: 326, k: 'drunk', x: -1.0, A: 1.4, w: 1.4, ph: 4.0 },
    { s: 338, k: 'bike', x: 1.6 }, { s: 340, k: 'pole', x: -2.9 },
    { s: 352, k: 'sign', x: -1.0 }, { s: 352, k: 'sign', x: 2.4 },
    { s: 366, k: 'thug', x: 0 },
    { s: 374, k: 'vomit', x: 2.65 },
    { s: 386, k: 'drunk', x: 1.6, A: 0.9, w: 1.8, ph: 0 }, { s: 387, k: 'drunk', x: -2.0, A: 0.9, w: 1.8, ph: 3.1 },
    { s: 401, k: 'fence', x: 0, hw: 1.2 },
    { s: 414, k: 'pole', x: -2.9 }, { s: 414, k: 'trash', x: 2.0 }, { s: 416, k: 'sign', x: -0.9 },
    { s: 429, k: 'thug', x: -1.2 },
    { s: 440, k: 'tout', x: 2.6 },
    { s: 452, k: 'drunk', x: -0.6, A: 1.6, w: 1.2, ph: 2.0 },
    { s: 465, k: 'sign', x: 1.2 }, { s: 466, k: 'sleeper', x: -1.9 },
    { s: 479, k: 'bike', x: -1.4 }, { s: 481, k: 'pole', x: 2.9 },
    { s: 490, k: 'vomit', x: 2.65 },
    { s: 497, k: 'drunk', x: -0.6, A: 1.3, w: 1.5, ph: 5.0 },
    { s: 508, k: 'tout', x: -2.6 },
    { s: 518, k: 'thug', x: 0.8 },
    // 駅構内コンコース（540〜660m）：終電前でごった返す
    { s: 551, k: 'oncoming', x: -2.3, vs: -1.3 },
    { s: 554, k: 'commuter', x: 2.7 },
    { s: 558, k: 'walker', x: 1.0, A: 1.6, w: 0.9, ph: 0 },
    { s: 565, k: 'liner', x: -0.8, vs: 1.2 }, { s: 566.1, k: 'liner', x: -0.8, vs: 1.2 }, { s: 567.2, k: 'liner', x: -0.8, vs: 1.2 },
    { s: 570, k: 'commuter', x: 2.4 },
    { s: 575, k: 'commuter', x: -2.7 },
    { s: 581, k: 'walker', x: 0.6, A: 1.8, w: 0.8, ph: 2.0 },
    { s: 587, k: 'oncoming', x: 2.0, vs: -1.5 },
    { s: 592, k: 'commuter', x: -1.4 }, { s: 593, k: 'commuter', x: 2.5 },
    { s: 600, k: 'liner', x: 1.0, vs: 1.3 }, { s: 601.1, k: 'liner', x: 1.0, vs: 1.3 }, { s: 602.2, k: 'liner', x: 1.0, vs: 1.3 },
    { s: 607, k: 'walker', x: -1.6, A: 1.2, w: 1.0, ph: 1.0 },
    { s: 614, k: 'pillar', x: -2.0 }, { s: 614, k: 'commuter', x: 2.8 },
    { s: 620, k: 'oncoming', x: 0.4, vs: -1.2 },
    { s: 626, k: 'commuter', x: -2.9 }, { s: 627, k: 'commuter', x: 2.0 },
    { s: 641, k: 'commuter', x: 2.6 }, { s: 644, k: 'commuter', x: 2.6 },   // エスカレーター待ちの列（右）
    { s: 647, k: 'oncoming', x: -2.5, vs: -1.0 },                             // 階段から降りてきた人（左）
    // ホーム（690〜1000m）：混雑の続き（終盤は気持ちよく走れる密度）
    { s: 706, k: 'commuter', x: 1.0 },
    { s: 722, k: 'walker', x: -1.2, A: 1.5, w: 0.8, ph: 1.0 },
    { s: 736, k: 'liner', x: 0.6, vs: 1.0 }, { s: 737.1, k: 'liner', x: 0.6, vs: 1.0 },
    { s: 750, k: 'pillar', x: -2.0 }, { s: 752, k: 'commuter', x: 1.9 },
    { s: 766, k: 'oncoming', x: -0.8, vs: -1.2 },
    { s: 780, k: 'walker', x: 0.5, A: 1.8, w: 0.7, ph: 3.0 },
    { s: 794, k: 'bench', x: -2.2 }, { s: 796, k: 'commuter', x: 1.6 },
    { s: 812, k: 'commuter', x: -0.5 }, { s: 814, k: 'commuter', x: 2.1 },
    { s: 828, k: 'oncoming', x: 1.2, vs: -1.0 },
    { s: 843, k: 'walker', x: 0, A: 2.0, w: 0.9, ph: 0.5 },
    { s: 858, k: 'pillar', x: -2.0 }, { s: 860, k: 'commuter', x: 2.2 },
    { s: 876, k: 'liner', x: -0.9, vs: 1.2 },
    { s: 893, k: 'bench', x: -2.2 },
    { s: 908, k: 'oncoming', x: 0.8, vs: -1.3 },
    { s: 924, k: 'commuter', x: -1.6 },
    { s: 940, k: 'walker', x: 0.6, A: 1.6, w: 0.8, ph: 2.0 },
    { s: 957, k: 'staff', x: 2.3 }, { s: 960, k: 'commuter', x: -1.9 },
    { s: 975, k: 'oncoming', x: -0.6, vs: -1.0 },
  ];

  // ---- v2.3：混雑モードで追加する人（ホームに上がった瞬間に有効になる。それまで・通常モードでは存在しない扱い）----
  // trio：同じ方向（奥へ）に vs m/s で歩く3人組。g＝組の番号。プレイヤーが wakeDist まで近づいてから歩き出す（v2 の歩行者と同じ）
  // crosser / drifter：プレイヤーが wake m まで近づくと、横へ vx m/s で動き出し、reach m 進んだら止まる
  const TRIO_V = 1.1;
  const trio = (g, s, xs) => xs.map((x, m) => ({ s, k: 'trio', x, vs: TRIO_V, g, m, crowd: 1 }));   // m＝組の中の左から何人目か（描画用）
  const phone = (s, x) => ({ s, k: 'phone', x, crowd: 1 });
  const CROWD = [
    // ① 831m 付近：横に広がる3人組＋両脇に乗車位置で並ぶ人。抜け道は3人の間の2か所だけ
    ...trio(1, 826, [-1.85, -0.05, 1.85]),
    phone(830.6, -2.75), phone(832, -2.75), phone(830, 2.75), phone(831.4, 2.75), phone(832.8, 2.75),
    { s: 850, k: 'crosser', x: 3.0, vx: -1.5, reach: 6.0, wake: 28, crowd: 1 },
    // ② 866m 付近：左に寄った3人組＋右端に立ち止まってスマホを見る人
    ...trio(2, 861, [-2.6, -0.8, 1.0]),
    phone(865.6, 2.75), phone(867, 2.75),
    { s: 884, k: 'drifter', x: 2.9, vx: -1.0, reach: 1.3, wake: 22, crowd: 1 },
    { s: 905, k: 'crosser', x: -3.0, vx: 1.4, reach: 6.0, wake: 26, crowd: 1 },
    { s: 915, k: 'drifter', x: 2.9, vx: -0.9, reach: 1.2, wake: 22, crowd: 1 },
    // ③ 932m 付近：右に寄った3人組＋左に並ぶ列
    ...trio(3, 926, [-1.0, 0.8, 2.6]),
    phone(930.5, -2.75), phone(932, -2.75), phone(933.5, -2.75),
    // ④ 951m 付近（女性専用車両の手前）：3人組の両脇にスマホの人。抜け道は3人の間の2か所だけ
    ...trio(4, 946, [-1.8, 0, 1.8]),
    phone(950.4, -2.75), phone(951.8, -2.75), phone(951, 2.75),
  ];
  const DEFS = OBSTACLES.concat(CROWD);   // g.obs[i] の定義は DEFS[i]（0..OBSTACLES.length−1 は v2.2 と同じ）

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function makeObstacleState() {
    return DEFS.map((d, i) => {
      const sz = SIZE[d.k] || [0.4, 0.3];
      const o = { i, k: d.k, s: d.s, x: d.x, hw: d.hw || sz[0], hd: sz[1], hit: false, hitT: 0, active: false, t0: -1 };
      if (d.crowd) { o.crowd = true; o.off = true; }   // 混雑モードの人：ホームに上がって混雑モードが ON になるまで存在しない
      return o;
    });
  }
  // v2.3：混雑モードの判定。表示（dispTime：0.1秒切り上げ）と同じ値で比べる＝「表示で30.0秒以上」なら ON
  function crowdOn(timeLeft) { return parseFloat(dispTime(timeLeft)) >= CFG.crowd.minLeft; }
  function judgeCrowd(g) {
    g.crowdPending = false;
    if (g.crowd != null) return;                 // 判定は1回だけ（ホームに上がった瞬間）
    g.crowd = crowdOn(g.timeLeft);
    g.crowdDisp = dispTime(g.timeLeft);
    if (g.crowd) for (const o of g.obs) if (o.crowd) o.off = false;
    emit(g, 'crowd', { on: g.crowd, timeDisp: g.crowdDisp, s: g.p.s });
  }
  function makeDownState() {
    return CFG.stairs.down.map((d, i) => ({ i, c: d.c0, x: d.x, hit: false, hitT: 0 }));
  }

  function createGame() {
    return {
      phase: 'title', sub: 'run', t: 0, timeLeft: CFG.timeLimit, anim: 0,
      p: { s: 0, x: 0, y: 0, v: 0, invuln: 0, fallT: 0, hitIdx: -1, hitKind: '', sideX: 0, fallX: 0, fallReturn: 'run' },
      input: { targetX: null, keyDir: 0 },
      obs: makeObstacleState(),
      down: makeDownState(),
      gate: { state: 'idle', p: 0, dir: 1, t: 0, errT: 0, openT: 0, passed: false },
      route: null, climb: { c: 0, target: 0, jamLeft: CFG.esc.jamTime, t: 0 },
      stats: { collisions: 0, gateFails: 0, taps: 0, stairTaps: 0, stairHits: 0, hitKinds: {}, squeezes: 0, squeezeT: 0 },
      endT: 0, result: null, events: [],
      crowd: null, crowdPending: false, crowdDisp: '', squeeze: false,   // v2.3：混雑モード（null＝まだ判定していない）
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
  const onStairs = g => g.route === 'stairs' && (g.sub === 'climb' || (g.sub === 'fall' && g.p.fallReturn === 'climb'));
  // タップ：改札のICタッチ／階段の一歩。それ以外の場面では何も起きない
  // steer（−1〜1、省略可）：階段でタップした位置。画面の左をタップすると左へ、右なら右へよける
  function tap(g, rng, steer) {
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
      if (steer != null && isFinite(steer)) setTargetX(g, clamp(g.p.x + clamp(steer, -1, 1) * st.tapSteer, st.xMin, st.xMax));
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
    if (onStairs(g)) return [CFG.stairs.xMin, CFG.stairs.xMax];
    if (g.route && s >= CFG.forkS && s < CFG.climbEnd) {
      return g.route === 'stairs' ? [-hw, -0.45] : [0.45, hw];
    }
    return [-hw, hw];
  }

  function areaOf(g) {
    if (g.sub === 'gate') return '改札';
    if (g.sub === 'climb' || onStairs(g)) return g.route === 'stairs' ? '階段' : 'エスカレーター';
    const s = g.p.s;
    if (s < CFG.gate.snapFrom) return '街';
    if (s < CFG.gate.s) return '改札';
    if (s < CFG.climb.start) return '駅構内';
    if (s < CFG.climbEnd) return g.route === 'stairs' ? '階段' : 'エスカレーター';
    return 'ホーム';
  }

  // ---- 障害物の動き（ゲーム内時刻のみに依存。チンピラ・キャッチだけプレイヤーに寄ってくる） ----
  function updateObstacles(g, h) {
    const t = g.t, p = g.p, hw = CFG.halfWidth;
    for (const o of g.obs) {
      if (o.off) continue;
      const d = DEFS[o.i];
      if (o.hit) { o.hitT += h; continue; }
      if (d.vx) {
        // v2.3：横切る人／ふらっと進路に入る人
        if (o.t0 < 0 && d.s - p.s < d.wake) o.t0 = t;
        if (o.t0 >= 0) o.x = d.x + Math.sign(d.vx) * Math.min(d.reach, Math.abs(d.vx) * (t - o.t0));
        continue;
      }
      // 駅の中の人は改札を通ってから歩き出す（改札で待った時間で位置が変わらないように）
      if (d.vs && o.t0 < 0 && d.s - p.s < CFG.wakeDist && (d.s < CFG.gate.s || g.gate.passed)) o.t0 = t;
      if (d.s > p.s + 80 || d.s < p.s - 20) { if (o.k !== 'thug' && o.k !== 'tout') continue; }
      if (MOVERS[o.k]) {
        if (d.A) o.x = clamp(d.x + d.A * Math.sin(d.w * t + d.ph), -hw + 0.3, hw - 0.3);
        if (d.vs && o.t0 >= 0) o.s = d.s + d.vs * (t - o.t0);
      } else if (o.k === 'thug') {
        const c = CFG.thug, ahead = o.s - p.s;
        o.active = g.sub !== 'climb' && ahead > 0 && ahead < c.range;
        if (o.active) {
          const dx = p.x - o.x, mv = c.lat * h;
          o.x = clamp(o.x + clamp(dx, -mv, mv), Math.max(-hw + 0.4, d.x - c.reach), Math.min(hw - 0.4, d.x + c.reach));
        }
      } else if (o.k === 'tout') {
        // キャッチ：店先に立っていて、近づくと声をかけながら寄ってくる（横へ最大2m・手前へ最大2m）
        const c = CFG.tout, ahead = o.s - p.s;
        const near = g.sub !== 'climb' && ahead > -0.5 && ahead < c.range;
        if (near && !o.active) { o.active = true; emit(g, 'call', { idx: o.i }); }
        if (!near && ahead < -0.5) o.active = false;
        if (o.active) {
          const dx = p.x - o.x, mv = c.lat * h;
          o.x = clamp(o.x + clamp(dx, -mv, mv), Math.max(-hw + 0.4, d.x - c.reach), Math.min(hw - 0.4, d.x + c.reach));
          o.s = Math.max(d.s - c.step, o.s - c.fwd * h);
        }
      }
    }
  }

  // 階段を降りてくる人（階段に入ってからの時間 climb.t で決まる）
  function downPos(d, tau) { return d.c0 - d.v * tau; }
  function updateDown(g, h) {
    for (const o of g.down) {
      if (o.hit) { o.hitT += h; continue; }
      o.c = downPos(CFG.stairs.down[o.i], g.climb.t);
    }
  }

  function overlap(o, p) {
    return Math.abs(o.x - p.x) < o.hw + CFG.playerHalfW && Math.abs(o.s - p.s) < o.hd + CFG.playerHalfD;
  }

  function startFall(g, o, kind, idx, ret) {
    const p = g.p;
    p.v = 0; p.fallT = 0; p.hitIdx = idx; p.hitKind = kind; p.fallX = p.x; p.fallReturn = ret;
    // 起き上がったら障害物の脇へよける（同じ物にまた当たらない）
    const gap = (o.hw != null ? o.hw : CFG.stairs.downHalfW) + CFG.playerHalfW + 0.15;
    const [lo, hi] = laneBounds(g);
    const cands = [o.x - gap, o.x + gap].filter(v => v >= lo && v <= hi);
    p.sideX = cands.length ? cands.reduce((a, b) => Math.abs(a - p.x) <= Math.abs(b - p.x) ? a : b) : clamp(p.x, lo, hi);
    g.sub = 'fall';
    g.stats.collisions++;
    g.stats.hitKinds[kind] = (g.stats.hitKinds[kind] || 0) + 1;
  }

  function checkCollision(g) {
    if (g.p.invuln > 0) return;
    for (const o of g.obs) {
      if (o.off || o.hit || Math.abs(o.s - g.p.s) > 3) continue;
      if (overlap(o, g.p)) {
        o.hit = true; o.hitT = 0;
        startFall(g, o, o.k, o.i, 'run');
        emit(g, 'hit', { kind: o.k, idx: o.i, s: g.p.s });
        return;
      }
    }
  }
  function checkStairCollision(g) {
    if (g.p.invuln > 0) return;
    const st = CFG.stairs, c = g.climb.c;
    for (const o of g.down) {
      if (o.hit || o.c < 0 || o.c > CFG.climb.len + 0.3) continue;
      if (Math.abs(o.x - g.p.x) < st.downHalfW + CFG.playerHalfW && Math.abs(o.c - c) < st.downHalfD + CFG.playerHalfD) {
        o.hit = true; o.hitT = 0;
        g.climb.target = g.climb.c;              // 予約していた歩数は消える
        startFall(g, o, 'down', o.i, 'climb');
        g.stats.stairHits++;
        emit(g, 'hit', { kind: 'down', idx: o.i, s: g.p.s });
        return;
      }
    }
  }

  // v2.3：混雑モードで追加した人の間（や脇）を、横の余裕 squeezeClear 未満ですり抜けている
  function squeezing(g) {
    const p = g.p, c = CFG.crowd;
    for (const o of g.obs) {
      if (!o.crowd || o.off || o.hit) continue;
      if (Math.abs(o.s - p.s) >= o.hd + CFG.playerHalfD + c.squeezeDepth) continue;
      if (Math.abs(o.x - p.x) - o.hw - CFG.playerHalfW < c.squeezeClear) return true;
    }
    return false;
  }

  function fallDur(g) { return CFG.fallTime + (g.p.fallReturn === 'climb' ? CFG.stairs.fallExtra : 0); }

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
      g.result = { success: false, remainM: remainM(g), fare: taxiFare(remainM(g)), area: areaOf(g), atLadies: atLadiesCar(g) };
      emit(g, 'depart', { area: g.result.area });
      return;
    }
    updateObstacles(g, h);
    const p = g.p;
    if (p.invuln > 0) p.invuln -= h;
    if (onStairs(g)) { g.climb.t += h; updateDown(g, h); }

    if (g.sub === 'run') {
      lateral(g, h);
      let vmax = CFG.runSpeed;
      if (g.crowd) {
        const sq = squeezing(g);
        if (sq) { vmax = CFG.crowd.squeezeSpeed; g.stats.squeezeT += h; if (!g.squeeze) { g.stats.squeezes++; emit(g, 'squeeze', { s: p.s }); } }
        g.squeeze = sq;
      }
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
        g.climb = { c: 0, target: 0, jamLeft: CFG.esc.jamTime, t: 0 };
        if (g.route === 'stairs') { p.x = clamp(p.x, CFG.stairs.xMin, CFG.stairs.xMax); updateDown(g, 0); }
        emit(g, 'climb', { route: g.route });
        return;
      }
      // v2.2：女性専用車両の区間に入った・その開いた扉の前に来た（演出用のイベントだけ。進行は止めない）
      const ls0 = ladiesStage(prevS), ls1 = ladiesStage(p.s);
      if (ls1 > ls0 && ls1 > 0) emit(g, 'ladies', { stage: ls1, s: p.s });
      for (const ds of CFG.ladies.doors) if (prevS < ds && p.s >= ds) emit(g, 'ladiesDoor', { s: ds });
      // 乗車判定はゴールの扉（2両目の最初の扉）だけ。女性専用車両の扉の前を通っても乗れない
      if (p.s >= CFG.doorS - 0.3) {
        p.s = CFG.doorS; g.phase = 'board'; g.endT = 0; p.boardX = p.x;
        g.result = { success: true, timeLeft: g.timeLeft, timeDisp: dispTime(g.timeLeft), remainM: 0, fare: 0 };
        emit(g, 'board', { timeLeft: g.timeLeft });
        return;
      }
      checkCollision(g);
    } else if (g.sub === 'fall') {
      p.fallT += h;
      const k = clamp((p.fallT - (fallDur(g) - 0.6)) / 0.5, 0, 1);
      p.x = p.fallX + (p.sideX - p.fallX) * k;
      if (p.fallT >= fallDur(g)) {
        p.x = p.sideX; g.sub = p.fallReturn === 'climb' ? 'climb' : 'run'; p.invuln = CFG.invulnTime;
        if (g.sub === 'climb') { g.climb.target = g.climb.c; g.input.targetX = null; }
        emit(g, 'getup');
      }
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
      if (g.route === 'stairs') {
        lateral(g, h);                           // v2：階段では左右に動いて、降りてくる人をよける
        const st = CFG.stairs;
        if (c.target > c.c) c.c = Math.min(c.target, c.c + st.stepSpeed * h);
        c.c += st.crawl * h;
        if (c.target < c.c) c.target = c.c;
      } else {
        // エスカレーターは右側の中央へ寄せる（対向者なし。コストは「詰まり」）
        p.x += clamp(1.6 - p.x, -4 * h, 4 * h);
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
      if (c.c >= L) { p.s = CFG.climbEnd; p.y = CFG.climb.rise; p.v = CFG.runSpeed * 0.4; g.sub = 'run'; g.crowdPending = true; emit(g, 'platform'); return; }
      if (g.route === 'stairs') checkStairCollision(g);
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
      // v2.3：ホームに上がったフレームの最後に混雑モードを判定（このフレームの HUD に出る残り時間と同じ値で判定する）
      if (g.crowdPending) judgeCrowd(g);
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
  // v2.2：女性専用車両の演出段階。0＝まだ／1＝「女性専用車両…！」（seeS〜）／2＝「開いてるのに乗れない…」（doorsS〜ゴール）
  function ladiesStage(s) {
    const c = CFG.ladies;
    if (s >= CFG.doorS) return 0;
    return s >= c.doorsS ? 2 : s >= c.seeS ? 1 : 0;
  }
  // 電車（女性専用車両の横）には着いているのに、ゴールの扉の手前にいる
  function atLadiesCar(g) { return g.p.s >= CFG.ladies.lostFrom && g.p.s < CFG.doorS; }
  function yen(n) { return n.toLocaleString('ja-JP') + '円'; }

  return {
    CFG, OBSTACLES, CROWD, DEFS, SIZE, PEOPLE, createGame, start, update, tap, setTargetX, setKeyDir,
    areaOf, laneBounds, remainM, taxiFare, dispTime, yen, clamp, downPos, onStairs, fallDur, ladiesStage, atLadiesCar, crowdOn, squeezing,
  };
});
