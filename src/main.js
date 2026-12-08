// 終電ダッシュ — 描画・入力・音・HUD（ロジックは logic.js の LTD）
(function () {
  'use strict';
  const L = window.LTD, CFG = L.CFG;
  const $ = id => document.getElementById(id);
  const stage = $('stage');
  const DEBUG = /[?&](debug|promo)/.test(location.search);
  const rng = () => Math.random();          // 毎回参照（テストで固定できるように）

  // ======================= 状態 =======================
  let g = L.createGame();
  let manual = false;
  let vt = 0;                 // 見た目用の時刻（ゲーム内時間のみで進む）
  let shakeT = 0;
  let popup = null;           // { text, cls, t0, dur }
  let events = [];            // drainEvents 用
  let jamEndT = -1, gateFlashT = -1, gateNgT = -1, tapPulse = 0, stairRate = 0;
  let resultShown = false, newBest = false;
  let best = loadBest();

  function loadBest() { try { const v = parseFloat(localStorage.getItem('last-train-dash.best')); return isFinite(v) ? v : null; } catch (e) { return null; } }
  function saveBest(v) { try { localStorage.setItem('last-train-dash.best', String(v)); } catch (e) { /* 保存できなくても続行 */ } }

  // ======================= Three.js =======================
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: DEBUG });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  stage.insertBefore(renderer.domElement, stage.firstChild);
  const scene = new THREE.Scene();
  const SKY = new THREE.Color(0x0b1030);
  scene.background = SKY.clone();
  scene.fog = new THREE.Fog(0x0b1030, 25, 150);
  const camera = new THREE.PerspectiveCamera(62, 9 / 16, 0.1, 400);
  const hemi = new THREE.HemisphereLight(0x8090ff, 0x302020, 0.9);
  scene.add(hemi);
  const amb = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(amb);
  const moon = new THREE.DirectionalLight(0xaabbff, 0.6);
  moon.position.set(-10, 30, 10); scene.add(moon);
  const keyLight = new THREE.PointLight(0xffe2b0, 30, 22, 1.6);   // プレイヤーの前を照らす街灯代わり
  scene.add(keyLight);

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  // ---- 素材 ----
  const matCache = {};
  function lam(color, opts) {
    const key = color + JSON.stringify(opts || {});
    if (!opts && matCache[key]) return matCache[key];
    const m = new THREE.MeshLambertMaterial(Object.assign({ color }, opts || {}));
    if (!opts) matCache[key] = m;
    return m;
  }
  function glow(color, intensity) { return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity || 1), fog: true }); }
  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
  const SPH = new THREE.SphereGeometry(1, 14, 10);
  function box(w, h, d, mat, x, y, z, parent) {
    const m = new THREE.Mesh(BOX, mat); m.scale.set(w, h, d); m.position.set(x || 0, y || 0, z || 0);
    (parent || scene).add(m); return m;
  }
  function cyl(r, h, mat, x, y, z, parent) {
    const m = new THREE.Mesh(CYL, mat); m.scale.set(r, h, r); m.position.set(x || 0, y || 0, z || 0);
    (parent || scene).add(m); return m;
  }
  function sph(r, mat, x, y, z, parent) {
    const m = new THREE.Mesh(SPH, mat); m.scale.set(r, r, r); m.position.set(x || 0, y || 0, z || 0);
    (parent || scene).add(m); return m;
  }
  const FONT = '"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans CJK JP","Yu Gothic",Meiryo,sans-serif';
  function textTex(text, o) {
    o = Object.assign({ w: 256, h: 128, bg: '#c4161c', fg: '#fff', size: 72, vertical: false, border: null, weight: 900 }, o || {});
    const c = document.createElement('canvas'); c.width = o.w; c.height = o.h;
    const x = c.getContext('2d');
    x.fillStyle = o.bg; x.fillRect(0, 0, o.w, o.h);
    if (o.border) { x.strokeStyle = o.border; x.lineWidth = Math.max(4, o.w * 0.04); x.strokeRect(x.lineWidth / 2, x.lineWidth / 2, o.w - x.lineWidth, o.h - x.lineWidth); }
    x.fillStyle = o.fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `${o.weight} ${o.size}px ${FONT}`;
    if (o.vertical) {
      const chars = [...text]; const step = o.h / (chars.length + 0.5);
      chars.forEach((ch, i) => x.fillText(ch, o.w / 2, step * (i + 0.75)));
    } else {
      const lines = text.split('\n'); const lh = o.size * 1.15;
      lines.forEach((ln, i) => x.fillText(ln, o.w / 2, o.h / 2 + (i - (lines.length - 1) / 2) * lh));
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }
  function signMesh(text, w, h, o, parent) {
    const tex = textTex(text, o);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, fog: true }));
    (parent || scene).add(m); return m;
  }
  // 決まった配置にするための疑似乱数（ゲームの判定には使わない）
  let seedV = 12345;
  const srand = () => { seedV = (seedV * 16807) % 2147483647; return seedV / 2147483647; };
  const pick = arr => arr[Math.floor(srand() * arr.length)];

  function windowTex(variant) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, 128, 128);
    seedV = 777 + variant * 31;
    for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) {
      const v = srand();
      x.fillStyle = v < 0.35 ? '#ffd890' : v < 0.5 ? '#bfe0ff' : v < 0.58 ? '#ff9fd0' : '#141820';
      x.fillRect(q * 32 + 6, r * 32 + 8, 20, 16);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  const winTex = [0, 1, 2].map(windowTex);

  // ======================= 人（図形） =======================
  // parts: hips(group) > torso, head, arms, legs。足元が原点。
  function makePerson(o) {
    o = Object.assign({ suit: 0x23304f, pants: null, skin: 0xf0c8a0, hair: 0x15110e, shirt: 0xffffff, tie: 0xc4161c, h: 1.0 }, o);
    const root = new THREE.Group();
    const hips = new THREE.Group(); hips.position.y = 0.92 * o.h; root.add(hips);
    const pantsM = lam(o.pants || o.suit), suitM = lam(o.suit), skinM = lam(o.skin), hairM = lam(o.hair), shoeM = lam(0x111111);
    const legs = [];
    for (const sx of [-1, 1]) {
      const leg = new THREE.Group(); leg.position.set(0.12 * sx, 0, 0); hips.add(leg);
      box(0.17, 0.5, 0.18, pantsM, 0, -0.25, 0, leg);
      const shin = new THREE.Group(); shin.position.y = -0.48; leg.add(shin);
      box(0.15, 0.44, 0.16, pantsM, 0, -0.2, 0, shin);
      box(0.17, 0.09, 0.3, shoeM, 0, -0.43, -0.05, shin);
      leg.userData.shin = shin; legs.push(leg);
    }
    const torso = new THREE.Group(); hips.add(torso);
    box(0.5, 0.62, 0.28, suitM, 0, 0.33, 0, torso);
    box(0.16, 0.3, 0.02, lam(o.shirt), 0, 0.46, -0.145, torso);
    const tie = box(0.07, 0.3, 0.02, lam(o.tie), 0, 0.42, -0.16, torso);
    const head = new THREE.Group(); head.position.y = 0.78; torso.add(head);
    box(0.26, 0.3, 0.27, skinM, 0, 0.0, 0, head);
    box(0.28, 0.1, 0.29, hairM, 0, 0.15, 0.01, head);
    box(0.28, 0.2, 0.06, hairM, 0, 0.05, 0.13, head);
    const arms = [];
    for (const sx of [-1, 1]) {
      const arm = new THREE.Group(); arm.position.set(0.32 * sx, 0.6, 0); torso.add(arm);
      box(0.13, 0.36, 0.14, suitM, 0, -0.17, 0, arm);
      const fore = new THREE.Group(); fore.position.y = -0.34; arm.add(fore);
      box(0.12, 0.3, 0.13, suitM, 0, -0.14, 0, fore);
      box(0.1, 0.1, 0.1, skinM, 0, -0.32, 0, fore);
      arm.userData.fore = fore; arms.push(arm);
    }
    root.userData = { hips, torso, head, legs, arms, tie, h: o.h };
    return root;
  }
  // 走り・歩き・転倒などのポーズ
  function poseRun(pp, ph, amt, lean) {
    const u = pp.userData, sw = Math.sin(ph) * amt;
    u.legs[0].rotation.x = sw; u.legs[1].rotation.x = -sw;
    u.legs[0].userData.shin.rotation.x = Math.max(0, -Math.sin(ph + 0.9)) * 1.4 * amt;
    u.legs[1].userData.shin.rotation.x = Math.max(0, Math.sin(ph + 0.9)) * 1.4 * amt;
    u.arms[0].rotation.x = -sw * 1.1; u.arms[1].rotation.x = sw * 1.1;
    u.arms[0].userData.fore.rotation.x = -0.9 * amt; u.arms[1].userData.fore.rotation.x = -0.9 * amt;
    u.arms[0].rotation.z = 0; u.arms[1].rotation.z = 0;
    u.torso.rotation.x = -(lean || 0); u.torso.rotation.z = 0; u.torso.rotation.y = 0;
    u.hips.position.y = 0.92 * u.h + Math.abs(Math.cos(ph)) * 0.08 * amt;
    u.head.rotation.set(0, 0, 0);
  }

  // ---- 主人公：スーツの会社員＋鞄＋肩に跳ねたネクタイ ----
  const hero = makePerson({ suit: 0x1f2a48, hair: 0x0e0b09 });
  scene.add(hero);
  const heroBag = new THREE.Group();
  box(0.42, 0.3, 0.1, lam(0x3a2414), 0, -0.12, 0, heroBag);
  box(0.16, 0.05, 0.03, lam(0x222222), 0, 0.05, 0, heroBag);
  heroBag.position.set(0, -0.36, 0); heroBag.rotation.y = Math.PI / 2;
  hero.userData.arms[1].userData.fore.add(heroBag);
  // 背中に跳ねるネクタイ（後ろ姿でも会社員と分かる）
  const flyTie = box(0.08, 0.34, 0.02, lam(0xc4161c), 0.06, 0.58, 0.17, hero.userData.torso);
  flyTie.rotation.z = 0.2;
  const icCard = box(0.09, 0.02, 0.13, glow(0x6fd6ff, 1.2), 0, -0.36, -0.06, hero.userData.arms[0].userData.fore);
  icCard.visible = false;
  // 転倒時の星
  const stars = new THREE.Group(); scene.add(stars);
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.09), glow(0xffe36a, 1.2));
    s.position.set(Math.cos(i / 4 * Math.PI * 2) * 0.35, 0, Math.sin(i / 4 * Math.PI * 2) * 0.35); stars.add(s);
  }
  const heroShadow = new THREE.Mesh(new THREE.CircleGeometry(0.45, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }));
  heroShadow.rotation.x = -Math.PI / 2; scene.add(heroShadow);

  // ======================= 街（0〜530m） =======================
  const W = CFG.halfWidth;
  // 地面
  box(40, 0.1, 620, lam(0x24252e), 0, -0.05, -260);
  box(6.6, 0.02, 560, lam(0x2f303a), 0, 0.005, -255);               // 走る路地（少し明るい）
  for (const sx of [-1, 1]) {
    box(0.2, 0.15, 560, lam(0x8a8a90), sx * 3.45, 0.07, -255);        // 縁石
    box(1.8, 0.12, 560, lam(0x3b3a44), sx * 4.5, 0.06, -255);        // 歩道
  }
  for (let s = 20; s < 520; s += 9) box(0.12, 0.02, 3, glow(0x777766, 0.5), 0, 0.02, -s);   // センターの破線
  // 建物と居酒屋
  const SHOP = ['居酒屋', '焼鳥', '大衆酒場', 'カラオケ', 'スナック', 'ラーメン', '串カツ', '飲み放題', '炉端焼', 'もつ鍋', 'おでん', '立ち飲み'];
  const NEON = ['#ff3b6b', '#ffd23f', '#35e0ff', '#ff7a2e', '#b06bff', '#6bff8a'];
  seedV = 4242;
  for (const sx of [-1, 1]) {
    let s = -30;
    while (s < 528) {
      const len = 7 + srand() * 7, hgt = 7 + srand() * 16, dep = 8;
      const zc = -(s + len / 2);
      const tex = winTex[Math.floor(srand() * 3)].clone(); tex.needsUpdate = true;
      tex.repeat.set(Math.max(1, Math.round(len / 3.5)) / 4, Math.max(1, Math.round(hgt / 3.2)) / 4);
      const col = pick([0x1d1f2b, 0x2a2333, 0x232a2f, 0x2d2622, 0x1f2430]);
      const m = new THREE.MeshLambertMaterial({ color: col, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.85 });
      box(dep, hgt, len - 0.4, m, sx * (5.5 + dep / 2), hgt / 2, zc);
      // 1階の店先
      if (srand() < 0.75) {
        const warm = pick([0xffc06a, 0xffd9a0, 0xff9e5a]);
        box(0.05, 2.4, len * 0.7, glow(warm, 0.85), sx * 5.47, 1.3, zc);
        const name = pick(SHOP);
        const nr = signMesh(name, len * 0.55, 0.7, { w: 512, h: 96, bg: pick(['#1c2a5a', '#7a1010', '#2a1a10']), fg: '#fff', size: 60 });
        nr.position.set(sx * 5.4, 2.75, zc); nr.rotation.y = -sx * Math.PI / 2;
        for (const dz of [-len * 0.3, len * 0.3]) {      // 赤提灯
          const lan = cyl(0.22, 0.5, glow(0xff4a2a, 1.1), sx * 5.0, 2.3, zc + dz);
          box(0.46, 0.06, 0.46, lam(0x111111), 0, 0.5, 0, lan).scale.set(1.0, 0.12, 1.0);
        }
      }
      // 突き出し看板（走る方向から見える向き）
      if (srand() < 0.7) {
        const name = pick(SHOP); const col2 = pick(NEON);
        const sg = signMesh(name, 0.8, 3.0, { w: 96, h: 384, bg: '#0d0d14', fg: col2, size: 72, vertical: true, border: col2 });
        sg.position.set(sx * 4.95, 4.6 + srand() * 2, zc + len * 0.2);
      }
      s += len;
    }
  }
  // 街灯
  for (let s = 10; s < 528; s += 28) {
    for (const sx of [-1, 1]) {
      cyl(0.07, 5.2, lam(0x555a60), sx * 3.9, 2.6, -s - (sx > 0 ? 14 : 0));
      sph(0.22, glow(0xfff1c8, 1.3), sx * 3.6, 5.2, -s - (sx > 0 ? 14 : 0));
    }
  }
  // 解散場所（スタート地点の背後）：店と「おつかれさまでした」
  const startSign = signMesh('忘年会 おつかれさまでした！', 5.5, 0.9, { w: 768, h: 128, bg: '#7a1010', fg: '#ffe36a', size: 64 });
  startSign.position.set(0, 3.6, 4.5);
  for (const [x, c] of [[-2.2, 0x4a4a52], [2.4, 0x5a3a2a], [-1.1, 0x2a3a5a]]) {
    const pp = makePerson({ suit: c, skin: 0xf2a890 }); pp.position.set(x, 0, 3.2); pp.rotation.y = Math.PI; scene.add(pp);
    poseRun(pp, 0, 0, 0); pp.userData.arms[0].rotation.x = -2.6;   // 手を振る同僚
  }
  // 駅舎（正面）
  const stFront = new THREE.Group(); scene.add(stFront);
  box(10, 6, 1, lam(0xd8d4c8), -9.2, 3, -530, stFront);
  box(10, 6, 1, lam(0xd8d4c8), 9.2, 3, -530, stFront);
  box(28.4, 4, 1, lam(0xd8d4c8), 0, 8, -530, stFront);
  const stName = signMesh('ほろよい駅', 9, 2.2, { w: 768, h: 192, bg: '#0d2a6a', fg: '#fff', size: 120, border: '#ffffff' });
  stName.position.set(0, 8.2, -529.4);
  const stSub = signMesh('HOROYOI STATION   改札はこちら ↓', 9, 0.8, { w: 1024, h: 96, bg: '#ffffff', fg: '#0d2a6a', size: 52 });
  stSub.position.set(0, 6.5, -529.4);
  box(28, 20, 1, lam(0x1a1c26), 0, 20, -531);

  // ======================= 駅構内（530〜690m） =======================
  box(9.2, 0.1, 160, lam(0xcac8be), 0, 0.02, -610);
  for (const sx of [-1, 1]) {
    box(0.3, 4.6, 125, lam(0xe6e2d6), sx * 4.6, 2.3, -592.5);
    box(0.32, 0.9, 125, lam(0x2a5aa0), sx * 4.58, 0.45, -592.5);                // 腰壁の帯
    box(0.3, 14, 36, lam(0xd0ccc0), sx * 4.6, 7, -673);
  }
  box(9.4, 0.2, 125, lam(0xf0eee6), 0, 4.6, -592.5);                            // 天井
  for (let s = 534; s < 655; s += 5) box(0.25, 0.05, 3.2, glow(0xf4fbff, 1.2), 0, 4.48, -s);
  // 広告（壁）
  seedV = 99;
  for (let s = 552; s < 650; s += 14) for (const sx of [-1, 1]) {
    const ad = signMesh(pick(['年末ジャンボ', '温泉へ行こう', '忘年会シーズン', '終電に注意', 'ほろよい線']), 3.2, 1.6,
      { w: 384, h: 192, bg: pick(['#ff7a2e', '#35a0ff', '#2ec27e', '#ff3b6b']), fg: '#fff', size: 56 });
    ad.position.set(sx * 4.43, 2.2, -s); ad.rotation.y = -sx * Math.PI / 2;
  }
  // 改札機
  const gateMachines = [], flaps = [];
  for (const x of [-3.0, -1.8, -0.6, 0.6, 1.8, 3.0]) {
    const gm = new THREE.Group(); gm.position.set(x, 0, -CFG.gate.s - 0.6); scene.add(gm);
    box(0.3, 1.0, 1.6, lam(0x9aa0aa), 0, 0.5, 0, gm);
    box(0.32, 0.05, 1.62, lam(0x3a3f4a), 0, 1.02, 0, gm);
    const pad = box(0.26, 0.03, 0.26, glow(0x35a0ff, 1.0), 0, 1.06, 0.55, gm);
    const lamp = box(0.1, 0.08, 0.1, glow(0x35ff7a, 1.0), 0, 1.1, -0.6, gm);
    gm.userData = { x, pad, lamp }; gateMachines.push(gm);
  }
  for (const lc of CFG.gate.laneCenters) {
    const pair = [];
    for (const sx of [-1, 1]) {
      const f = box(0.42, 0.45, 0.06, lam(0xd33a3a), lc + sx * 0.36, 0.65, -CFG.gate.s - 0.3);
      pair.push(f);
    }
    flaps.push({ lc, pair });
  }
  // 分岐の吊り看板と仕切り
  const forkSignL = signMesh('← 階段\n速い・タップ連打', 2.6, 1.0, { w: 512, h: 200, bg: '#ffd23f', fg: '#1a1300', size: 64 });
  forkSignL.position.set(-1.9, 4.0, -CFG.forkS + 30);
  const forkSignR = signMesh('エスカレーター →\n自動・遅い', 2.6, 1.0, { w: 512, h: 200, bg: '#35a0ff', fg: '#fff', size: 58 });
  forkSignR.position.set(1.9, 4.0, -CFG.forkS + 30);
  box(0.3, 1.1, CFG.climb.start - CFG.forkS, lam(0x8a8f99), 0, 0.55, -(CFG.forkS + CFG.climb.start) / 2);
  for (let s = CFG.forkS - 30; s < CFG.forkS; s += 1.2) box(0.12, 0.02, 0.6, glow(0xffd23f, 0.9), 0, 0.03, -s); // 分岐へ導く線
  // 階段（左）
  const C0 = CFG.climb.start, CL = CFG.climb.len, RISE = CFG.climb.rise;
  const NSTEP = 40;
  for (let i = 0; i < NSTEP; i++) {
    const s0 = C0 + i * CL / NSTEP, y0 = (i + 1) * RISE / NSTEP;
    box(2.9, y0, CL / NSTEP, lam(i % 2 ? 0xbab6aa : 0xc8c4b8), -1.75, y0 / 2, -(s0 + CL / NSTEP / 2));
    box(2.9, 0.03, 0.08, glow(0xffd23f, 0.7), -1.75, y0 + 0.01, -(s0 + 0.04));
  }
  // エスカレーター（右）：傾いたステップ帯（テクスチャが流れる）＋手すり
  const escTexC = document.createElement('canvas'); escTexC.width = 64; escTexC.height = 64;
  { const x = escTexC.getContext('2d'); x.fillStyle = '#5a5e66'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#2a2d33'; for (let i = 0; i < 64; i += 8) x.fillRect(0, i, 64, 3); x.fillStyle = '#ffd23f'; x.fillRect(0, 0, 5, 64); x.fillRect(59, 0, 5, 64); }
  const escTex = new THREE.CanvasTexture(escTexC); escTex.wrapS = escTex.wrapT = THREE.RepeatWrapping; escTex.repeat.set(1, 30);
  const slopeLen = Math.hypot(CL, RISE), slopeAng = Math.atan2(RISE, CL);
  const escBelt = new THREE.Mesh(new THREE.PlaneGeometry(1.4, slopeLen), new THREE.MeshLambertMaterial({ map: escTex }));
  escBelt.rotation.x = -Math.PI / 2 + slopeAng; escBelt.position.set(1.6, RISE / 2 + 0.02, -(C0 + CL / 2)); scene.add(escBelt);
  for (const dx of [-0.85, 0.85]) {
    const rail = box(0.16, 1.0, slopeLen, lam(0x9aa0aa), 1.6 + dx, RISE / 2 + 0.5, -(C0 + CL / 2));
    rail.rotation.x = slopeAng;
    const hand = box(0.12, 0.08, slopeLen, lam(0x111111), 1.6 + dx, RISE / 2 + 1.05, -(C0 + CL / 2));
    hand.rotation.x = slopeAng;
  }
  // 斜めの側面（階段とエスカレーターの間）
  const midWall = box(0.3, 1, slopeLen, lam(0x8a8f99), 0, RISE / 2, -(C0 + CL / 2)); midWall.rotation.x = slopeAng;
  // エスカレーターで詰まる「前の人」
  const jammer = makePerson({ suit: 0x6a5a48, hair: 0x3a2a1a, tie: 0x2a2a2a }); scene.add(jammer);
  box(0.5, 0.4, 0.25, lam(0xb08040), 0, 1.15, 0.2, jammer.userData.torso);   // 大きな紙袋
  poseRun(jammer, 0, 0, 0);
  // 詰まりの前にも人が立っている（駅全体が混んでいる）：前の人と一緒に止まって、一緒に動き出す
  const riders = [1.3, 2.6, 3.9, 5.2].map((dc, i) => {
    const r = makePerson({ suit: [0x504a60, 0x2a4a3a, 0x6a3030, 0x303848][i], tie: 0x2a2a2a, hair: [0x1a1410, 0x5a3a1a, 0x222222, 0x1a1410][i] });
    scene.add(r); poseRun(r, 0, 0, 0); r.userData.dc = dc; return r;
  });
  // 階段を降りてくる人（logic の CFG.stairs.down と 1 対 1）
  const downMesh = CFG.stairs.down.map((d, i) => {
    const pp = makePerson({ suit: [0x6a3030, 0x2a4a3a, 0x504a60, 0x7a6a50, 0x303848, 0x5a2a6a, 0x3a3a3a][i % 7], tie: 0x2a2a2a, hair: [0x1a1410, 0x5a3a1a, 0x222222][i % 3] });
    if (i % 2) box(0.4, 0.3, 0.12, lam(0x3a2414), 0, -0.3, 0, pp.userData.arms[1].userData.fore);   // 鞄
    pp.rotation.y = Math.PI; scene.add(pp); return pp;
  });
  // 壁際の人混み（当たり判定なし・見た目だけ）：コンコースとホームの両端
  const crowd = [];
  seedV = 2027;
  for (let s = 546; s < 628; s += 2.6 + srand() * 2.4) {
    for (const sx of [-1, 1]) {
      if (srand() < 0.3) continue;
      const pp = makePerson({ suit: pick([0x6a3030, 0x2a4a3a, 0x504a60, 0x7a6a50, 0x303848, 0x3a3a3a]), tie: pick([0x2a2a2a, 0x5a2a6a, 0xc4161c]), hair: pick([0x1a1410, 0x5a3a1a, 0x222222]) });
      pp.position.set(sx * (3.75 + srand() * 0.5), 0, -s); pp.rotation.y = srand() < 0.5 ? Math.PI : 0; scene.add(pp);
      poseRun(pp, 0, 0, 0); if (srand() < 0.5) { pp.userData.arms[0].rotation.x = -1.2; pp.userData.head.rotation.x = 0.35; }
      crowd.push({ pp, ph: srand() * 6, walk: srand() < 0.35 });
    }
  }
  for (let s = CFG.climbEnd + 8; s < CFG.doorS - 20; s += 7 + srand() * 6) {
    if (srand() < 0.4) continue;
    const pp = makePerson({ suit: pick([0x6a3030, 0x2a4a3a, 0x504a60, 0x7a6a50, 0x303848]), tie: 0x2a2a2a, hair: pick([0x1a1410, 0x5a3a1a, 0x222222]) });
    pp.position.set(-4.1 + srand() * 0.3, RISE, -s); pp.rotation.y = Math.PI / 2; scene.add(pp);
    poseRun(pp, 0, 0, 0); pp.userData.arms[0].rotation.x = -1.2; pp.userData.head.rotation.x = 0.35;
    crowd.push({ pp, ph: 0, walk: false });
  }
  // エスカレーター待ちの列（右）・階段の下（左）にも見た目だけの人
  for (const [x, s] of [[3.0, 649], [3.1, 652.5], [3.0, 656], [-3.1, 654]]) {
    const pp = makePerson({ suit: pick([0x504a60, 0x7a6a50, 0x303848]), tie: 0x2a2a2a }); pp.position.set(x, 0, -s); scene.add(pp); poseRun(pp, 0, 0, 0);
    crowd.push({ pp, ph: 0, walk: false });
  }

  // ======================= ホーム（690〜） =======================
  const PY = RISE;
  const PLEN = 500, PZ = -(CFG.climbEnd + PLEN / 2);                                    // ホーム 690〜1190m（v2.1：電車が 996〜1156m に移ったので奥を延長）
  box(8.2, 0.4, PLEN, lam(0x9a9890), -0.5, PY - 0.2, PZ);
  box(0.5, 0.02, PLEN, glow(0xd8b020, 0.9), 3.1, PY + 0.01, PZ);   // 点字ブロック
  box(0.15, 0.03, PLEN, lam(0xeeeeee), 3.55, PY + 0.01, PZ);
  box(0.4, 14, PLEN, lam(0xb8b4a8), -4.7, PY + 3, PZ);
  box(12, 0.3, PLEN, lam(0x3a3c44), 1, PY + 4.6, PZ);              // 屋根
  for (let s = CFG.climbEnd + 3; s < CFG.climbEnd + PLEN; s += 6) box(0.3, 0.06, 3.6, glow(0xeaf6ff, 1.1), -0.5, PY + 4.42, -s);
  box(6, 0.1, PLEN, lam(0x2a241e), 6.2, PY - 1.3, PZ);              // 線路
  for (const dx of [-0.75, 0.75]) box(0.1, 0.12, PLEN, lam(0x8a8a90), 6.2 + dx, PY - 1.2, PZ);   // レール（電車がいない区間でも線路と分かる）
  const hSign = signMesh('終電 0:12発  各駅停車  ほろよい台 行', 6, 0.7, { w: 1024, h: 112, bg: '#111', fg: '#ff8a2e', size: 54 });
  hSign.position.set(-0.6, PY + 3.4, -(CFG.climbEnd + 6));
  // 案内：電車はホームの奥に停車中
  for (const s of [CFG.climbEnd + 40, CFG.climbEnd + 120]) {
    const gs = signMesh(`終電はこの先 ↑  ${CFG.doorS - s}m`, 3.4, 0.6, { w: 768, h: 128, bg: '#0d2a6a', fg: '#fff', size: 60 });
    gs.position.set(-0.6, PY + 3.7, -s);
  }
  // 乗車位置の表示
  const doorS = CFG.doorS;
  const markTex = textTex('乗車位置', { w: 256, h: 128, bg: '#1a6a2a', fg: '#fff', size: 64 });
  const floorMark = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.8), new THREE.MeshBasicMaterial({ map: markTex, transparent: true }));
  floorMark.rotation.x = -Math.PI / 2; floorMark.rotation.z = Math.PI / 2; floorMark.position.set(2.4, PY + 0.03, -doorS); scene.add(floorMark);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 6, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  beam.position.set(2.8, PY + 3, -doorS); scene.add(beam);
  // 電車（右側）：ホームの奥に停車中。すべての扉が開いていて、車内の明かりが見える
  // 車体は扉の部分をくり抜いて作る（扉の穴から車内の床・つり革・向かい側の扉が見える）
  const train = new THREE.Group(); scene.add(train);
  const TX = 5.4, doors = [];
  const DH = 0.65;                                  // 扉の穴の幅の半分
  const bodyM = lam(0xc8ccd2), greenM = lam(0x1f9a4a), orangeM = lam(0xff8a2e), pinkM = lam(0xff4f9a);
  const inWallM = glow(0xf3e6c4, 0.95), inFloorM = lam(0x6a6258), inCeilM = glow(0xfffaf0, 1.25), poleM = lam(0xd8d8d8), seatM = lam(0x3a5aa8);
  let targetDoor = null;
  const TR = CFG.trainRearS;
  for (let i = 0; i < CFG.trainCars; i++) {
    const c0 = TR + i * CFG.carLen, cc = c0 + CFG.carLen / 2;
    const dsl = [-6, 0, 6].map(dz => cc + dz);
    // 扉と扉の間の車体（s の区間ごと）
    const cuts = [c0 + 0.25, ...dsl.flatMap(ds => [ds - DH, ds + DH]), c0 + CFG.carLen - 0.25];
    for (let k = 0; k < cuts.length; k += 2) {
      const a = cuts[k], b = cuts[k + 1], len = b - a, mz = -(a + b) / 2;
      box(2.9, 3.2, len, bodyM, TX, PY + 1.7, mz, train);
      box(2.95, 0.25, len, i === 0 ? pinkM : greenM, TX, PY + 1.0, mz, train);   // v2.2：1両目（女性専用車両）は帯もピンク
      box(2.95, 0.1, len, orangeM, TX, PY + 3.0, mz, train);
      if (i === 0 && k === 0) {
        // 最後尾の乗務員室（1両目＝女性専用車両の端）：客用の窓ではなく、乗務員扉と小窓
        const cs = a + 1.2;
        box(2.93, 2.3, 0.04, lam(0x6a6e76), TX, PY + 1.55, -(cs - 0.4), train);
        box(2.93, 2.3, 0.04, lam(0x6a6e76), TX, PY + 1.55, -(cs + 0.4), train);
        box(2.93, 0.6, 0.6, glow(0xd8e4f0, 0.55), TX, PY + 2.25, -cs, train);
        box(2.95, 0.05, 0.25, lam(0x9aa0aa), TX, PY + 1.4, -(cs + 0.25), train);   // 取っ手
        box(2.93, 0.7, 0.9, glow(0xd8e4f0, 0.55), TX, PY + 2.25, -(a + 2.4), train);  // 車掌の窓
      } else if (len > 2) box(2.92, 0.8, len - 0.8, glow(0xfff6dc, 1.0), TX, PY + 2.25, mz, train);   // 窓（車内の明かり）
    }
    for (const ds of dsl) {
      // 扉の上下の車体
      box(2.9, 1.0, DH * 2, bodyM, TX, PY + 2.8, -ds, train);
      box(2.95, 0.1, DH * 2, orangeM, TX, PY + 3.0, -ds, train);
      box(2.9, 0.12, DH * 2, inFloorM, TX, PY + 0.06, -ds, train);                 // 車内の床（敷居の高さ）
      // 車内：明るい壁（向かい側の閉じた扉）・天井の灯り・手すり・座席の端
      box(0.05, 2.1, DH * 2, inWallM, TX + 1.38, PY + 1.2, -ds, train);
      box(0.06, 1.2, 0.5, lam(0x9aa0aa), TX + 1.34, PY + 1.3, -ds - 0.27, train);
      box(0.06, 1.2, 0.5, lam(0x9aa0aa), TX + 1.34, PY + 1.3, -ds + 0.27, train);
      box(2.8, 0.05, DH * 2, inCeilM, TX, PY + 2.28, -ds, train);
      for (const sz of [-1, 1]) box(2.84, 2.1, 0.02, inWallM, TX, PY + 1.17, -ds + sz * (DH - 0.011), train);   // 扉の穴の側壁も車内の明かり（斜めから見ても開いていると分かる）
      cyl(0.03, 2.2, poleM, TX + 0.2, PY + 1.2, -ds, train);
      for (const sz of [-1, 1]) box(0.9, 0.42, 0.06, seatM, TX + 0.75, PY + 0.45, -ds + sz * (DH - 0.04), train);
      const grp = new THREE.Group(); grp.position.set(TX - 1.47, PY, -ds); train.add(grp);
      const isT = Math.abs(ds - doorS) < 0.1, isL = i === 0;   // isL：女性専用車両の扉（開いているが乗れない）
      const fc = isT ? 0x7dff9a : isL ? 0xff4f9a : 0x333333, fi = isT ? 1.4 : isL ? 1.2 : 1;
      box(0.04, 0.1, 1.5, glow(fc, fi), 0, 2.3, 0, grp);       // 枠（目標ドアは緑に光る／女性専用車両の扉はピンク）
      for (const sz of [-1, 1]) box(0.04, 2.2, 0.08, glow(fc, fi), 0, 1.15, sz * 0.72, grp);
      // 扉の板は車体の壁の中（戸袋）へ引き込まれる：開いているときは壁に隠れ、閉まると穴をふさぐ
      const pl = box(0.06, 2.1, 0.66, lam(0xdadde2), 0.06, 1.17, -0.34, grp);
      const pr = box(0.06, 2.1, 0.66, lam(0xdadde2), 0.06, 1.17, 0.34, grp);
      box(0.07, 0.6, 0.4, glow(0xfff6dc, 1.0), -0.04, 1.6, 0, pl).scale.set(1, 0.3, 0.6);
      box(0.07, 0.6, 0.4, glow(0xfff6dc, 1.0), -0.04, 1.6, 0, pr).scale.set(1, 0.3, 0.6);
      // ホームの床にこぼれる車内の明かり（扉が開いている印。閉まると消える）
      const spill = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.5), new THREE.MeshBasicMaterial({ color: 0xffe8b0, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }));
      spill.rotation.x = -Math.PI / 2; spill.position.set(TX - 2.05, PY + 0.02, -ds); train.add(spill);
      const d = { s: ds, grp, pl, pr, open: 1, spill, ladies: isL };
      doors.push(d); if (isT) targetDoor = d;
    }
  }
  // 最後尾の妻面（編成の端）。ホームを走ってくると正面に見える：赤い尾灯・乗務員室の窓・行先表示・帯の回り込み。
  // 発車は奥（s が増える向き）へ。プレイヤーは最後尾に追いつく形なので、尾灯の側＝こちら向きで自然。
  const F = -(TR - 0.07);                               // 妻面の表面（プレイヤー側）
  box(2.9, 3.2, 0.3, lam(0xb8bcc2), TX, PY + 1.7, -(TR + 0.1), train);
  box(2.95, 0.25, 0.04, greenM, TX, PY + 1.0, F, train);                        // 緑の帯が妻面にも回り込む
  box(2.95, 0.1, 0.04, orangeM, TX, PY + 3.0, F - 0.01, train);
  box(2.9, 0.35, 0.3, lam(0x2a2c30), TX, PY + 0.12, -(TR + 0.1), train);       // 床下のスカート
  box(0.5, 0.25, 0.6, lam(0x3a3c40), TX, PY - 0.05, -(TR - 0.2), train);       // 連結器
  for (const dx of [-0.75, 0.75]) box(1.05, 0.95, 0.05, glow(0x1a2230, 1), TX + dx, PY + 2.15, F, train);   // 乗務員室の窓（左右）
  box(0.12, 0.95, 0.05, lam(0x8a8e96), TX, PY + 2.15, F - 0.005, train);
  box(0.5, 0.6, 0.02, glow(0xd8e4f0, 0.45), TX - 0.75, PY + 2.05, F + 0.035, train);   // 乗務員室の灯り
  for (const dx of [-1.1, 1.1]) box(0.42, 0.22, 0.06, glow(0xff2020, 2.2), TX + dx, PY + 1.3, F, train);     // 赤い尾灯（遠くからまず見える）
  signMesh('ほろよい台', 1.3, 0.3, { w: 256, h: 64, bg: '#111', fg: '#ff8a2e', size: 40 }, train).position.set(TX, PY + 2.85, F + 0.03);
  // 編成の端の目印：ホームの床に「最後尾」表示（ゴールの扉の手前、車体の端の横）
  // 走ってくる向き（奥＝文字の上）から読める向きに置く
  const rearTex = textTex('最後尾', { w: 384, h: 128, bg: '#7a1a1a', fg: '#fff', size: 80 });
  const rearMark = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.5), new THREE.MeshBasicMaterial({ map: rearTex, transparent: true }));
  rearMark.rotation.x = -Math.PI / 2; rearMark.position.set(2.15, PY + 0.03, -(TR - 1.0)); scene.add(rearMark);

  // ---- v2.2：1両目＝女性専用車両（CFG.ladies：976–996m）。扉は開いているが乗れない ----
  // 走ってくるプレイヤーから正面に読めるもの（妻面の大ステッカー・ホームの吊り看板）と、
  // 横を通るときに見えるもの（扉わきのステッカー・ホーム床の乗車位置表示）を重ねる。
  const LAD = CFG.ladies;
  const ladyStyle = { bg: '#ff4f9a', fg: '#fff', border: '#fff' };
  // 妻面（編成の端、正面に見える面）：尾灯と窓の下に横長の大ステッカー
  signMesh('女性専用車両', 1.7, 0.42, Object.assign({ w: 1024, h: 252, size: 150 }, ladyStyle), train).position.set(TX, PY + 1.48, F + 0.04);   // 尾灯（±1.1m）の内側
  // ホームの吊り看板（車体の横、線路寄り。正面を向いているので走りながら読める）
  const ladyHang = new THREE.Group(); scene.add(ladyHang);
  ladyHang.position.set(1.9, PY + 3.55, -(LAD.from + 0.5));
  signMesh('女性専用車両', 4.0, 0.92, Object.assign({ w: 1024, h: 236, size: 172 }, ladyStyle), ladyHang);
  signMesh('一般の車両は この先 2両目から ↑', 4.0, 0.36, { w: 1024, h: 92, bg: '#fff', fg: '#c2185b', size: 60 }, ladyHang).position.y = -0.66;
  for (const dx of [-1.7, 1.7]) box(0.03, 0.6, 0.03, lam(0x777777), dx, 0.75, 0, ladyHang);   // 吊り金具
  // 扉わきのステッカー（車体側面。プラットホーム側＝−x を向く）と、ホーム床のピンクの乗車位置表示
  for (const ds of LAD.doors) {
    for (const sz of [-1, 1]) {
      const st = signMesh('女性\n専用車', 0.5, 0.5, { w: 256, h: 256, bg: '#ff4f9a', fg: '#fff', size: 84, border: '#fff' }, train);
      st.rotation.y = -Math.PI / 2; st.position.set(TX - 1.47, PY + 1.55, -(ds + sz * (DH + 0.42)));
    }
    // 走ってくる向き（奥＝文字の上）から読める向き（「最後尾」表示と同じ）
    const lm = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.55), new THREE.MeshBasicMaterial({ map: textTex('女性専用', { w: 384, h: 140, bg: '#ff4f9a', fg: '#fff', size: 92 }), transparent: true }));
    lm.rotation.x = -Math.PI / 2; lm.position.set(2.15, PY + 0.03, -ds); scene.add(lm);
  }

  // ======================= 障害物 =======================
  const obsMesh = [];
  const SIGN_TXT = ['生ビール\n190円', '飲み放題\n980円', '焼鳥\n一本80円', '二次会\nどうぞ', 'カラオケ\n60分'];
  // v2.3：L.DEFS＝v2.2 の障害物＋混雑モードの人（混雑モードが ON になるまで非表示）
  L.DEFS.forEach((d, idx) => {
    const grp = new THREE.Group(); let parts = null;
    const yb = d.s > CFG.climbEnd ? PY : 0;
    switch (d.k) {
      case 'drunk': {
        parts = makePerson({ suit: pick([0x5a5f6a, 0x4a4038, 0x3a4a5a]), skin: 0xff9c88, tie: 0xffd23f });
        box(0.3, 0.06, 0.29, lam(0xc4161c), 0, 0.12, 0, parts.userData.head);  // ネクタイ鉢巻
        const box2 = box(0.3, 0.12, 0.2, lam(0xf0e0b0), 0, -0.34, 0, parts.userData.arms[1].userData.fore); // 折詰
        box2.rotation.y = 0.2; grp.add(parts); break;
      }
      case 'thug': {
        parts = makePerson({ suit: 0x7a2a9a, pants: 0xeeeeee, shirt: 0xffd23f, tie: 0xffd23f, skin: 0xe8b890, hair: 0x2a1a0a, h: 1.05 });
        box(0.3, 0.16, 0.42, lam(0x2a1a0a), 0, 0.2, -0.08, parts.userData.head);   // リーゼント
        box(0.27, 0.06, 0.02, lam(0x050505), 0, 0.03, -0.14, parts.userData.head); // サングラス
        grp.add(parts); break;
      }
      case 'sleeper': {
        // 寝転ぶ酔っ払い：道を横切るように仰向けで寝ている（幅広・低い）。一升瓶と「Zzz」
        parts = makePerson({ suit: pick([0x4a4038, 0x5a5f6a, 0x38404a]), skin: 0xff9c88, tie: 0xffd23f });
        box(0.3, 0.06, 0.29, lam(0xc4161c), 0, 0.12, 0, parts.userData.head);
        const lay = new THREE.Group(); lay.add(parts); grp.add(lay);
        parts.rotation.set(Math.PI / 2, 0, Math.PI / 2); parts.position.set(0.85, 0.16, 0);   // 仰向け：頭が −x、足が +x、顔は上
        const bottle = cyl(0.07, 0.36, lam(0x2a6a3a), -0.7, 0.07, 0.35, grp); bottle.rotation.z = Math.PI / 2;
        const zz = signMesh('Zzz…', 0.7, 0.35, { w: 192, h: 96, bg: 'rgba(0,0,0,0)', fg: '#bfe0ff', size: 64 }, grp);
        zz.material.transparent = true; zz.position.set(-0.9, 0.9, 0); grp.userData.zz = zz;
        grp.userData.lay = lay;
        break;
      }
      case 'vomit': {
        // 吐いている人：道の端でうずくまる。手前に「跡」（記号的な水たまり＋もやもや線）
        const side = Math.sign(d.x) || 1;
        parts = makePerson({ suit: pick([0x5a4a6a, 0x4a5a48, 0x6a5040]), skin: 0xb8d0a0, tie: 0x2a2a2a });
        const body = new THREE.Group(); body.add(parts); body.position.set(side * 0.25, 0, 0.1); grp.add(body);
        grp.userData.body = body;
        const pud = new THREE.Mesh(new THREE.CircleGeometry(0.42, 18), new THREE.MeshBasicMaterial({ color: 0xc8c070, transparent: true, opacity: 0.75, fog: true }));
        pud.rotation.x = -Math.PI / 2; pud.scale.set(1.25, 0.8, 1); pud.position.set(-side * 0.2, 0.02, 0.35); grp.add(pud);
        for (const [x, z, r] of [[-0.35, 0.2, 0.12], [-0.05, 0.6, 0.09], [0.1, 0.25, 0.07]]) {
          const dm = new THREE.Mesh(new THREE.CircleGeometry(r, 10), pud.material); dm.rotation.x = -Math.PI / 2; dm.position.set(-side * 0.2 + x * side, 0.025, z); grp.add(dm);
        }
        const wav = signMesh('〰', 0.5, 0.35, { w: 128, h: 96, bg: 'rgba(0,0,0,0)', fg: '#d8f070', size: 80 }, grp);
        wav.material.transparent = true; wav.position.set(-side * 0.15, 0.5, 0.35); grp.userData.wav = wav;
        break;
      }
      case 'tout': {
        // キャッチ：夜のお店の前。黒服・蝶ネクタイ・手にチラシ。背後にお店の看板
        parts = makePerson({ suit: 0x111114, pants: 0x111114, shirt: 0xffffff, tie: 0xff3b8b, skin: 0xf0c8a0, hair: 0x6a4a2a, h: 1.02 });
        box(0.2, 0.26, 0.02, lam(0xff7ac0), 0, -0.36, -0.08, parts.userData.arms[1].userData.fore);   // チラシ
        grp.add(parts);
        const side = Math.sign(d.x) || 1;
        const shop = signMesh(pick(['ラウンジ\n蝶', 'スナック\nほろよい', 'CLUB\n月夜']), 1.4, 0.9, { w: 256, h: 160, bg: '#1a0620', fg: '#ff6ad0', size: 52, border: '#ff6ad0' });
        shop.position.set(side * 5.3, 2.4, -d.s); shop.rotation.y = -side * Math.PI / 2;
        box(0.05, 2.2, 1.6, glow(0xff5ab8, 0.9), side * 5.45, 1.2, -d.s);                         // ピンクの店先
        const bub = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTex('お兄さん！\n一杯どう？', { w: 320, h: 160, bg: '#ffffff', fg: '#c4166a', size: 46, border: '#c4166a' }), fog: false, depthTest: false }));
        bub.scale.set(1.5, 0.75, 1); bub.position.set(0, 2.45, 0); bub.renderOrder = 5; bub.visible = false; grp.add(bub);
        grp.userData.bub = bub;
        break;
      }
      case 'liner': case 'oncoming':
      case 'walker': case 'commuter': case 'staff': {
        const cs = d.k === 'staff' ? 0x1a3a7a : pick([0x6a3030, 0x2a4a3a, 0x504a60, 0x7a6a50, 0x303848]);
        parts = makePerson({ suit: cs, tie: d.k === 'staff' ? 0xc4161c : pick([0x2a2a2a, 0x5a2a6a]), hair: pick([0x1a1410, 0x5a3a1a, 0x222222]) });
        if (d.k === 'staff') box(0.32, 0.08, 0.34, lam(0x1a3a7a), 0, 0.2, 0, parts.userData.head);
        if (d.k === 'commuter') box(0.08, 0.16, 0.02, glow(0x9fd8ff, 1.0), 0, -0.34, -0.08, parts.userData.arms[0].userData.fore);
        grp.add(parts); break;
      }
      // ---- v2.3：混雑モードの人 ----
      case 'trio': {
        // 同じ方向へゆっくり歩く3人組：私服の若者。背中を向けて横に広がり、しゃべりながら歩く
        const cols = [[0x3a6ab0, 0x22262e], [0xd06a3a, 0x3a3020], [0x6a9a4a, 0x2a2a3a], [0xb04a7a, 0x22262e], [0xd8c8a0, 0x30303a]];
        const [top, bottom] = cols[(d.g * 3 + d.m) % cols.length];
        parts = makePerson({ suit: top, pants: bottom, shirt: top, tie: top, hair: pick([0x2a1a0a, 0x6a4a2a, 0x1a1410]), h: 0.97 });
        if (d.m === 1) {
          const bub = signMesh('それでさ〜ｗ', 1.2, 0.42, { w: 300, h: 104, bg: '#ffffff', fg: '#333', size: 44, border: '#999' }, grp);
          bub.position.set(0, 2.25, 0); grp.userData.bub = bub;   // 3人組は奥を向いて歩く（grp は回さない）＝板の表がプレイヤー側
        }
        box(0.34, 0.4, 0.14, lam(pick([0x222222, 0x8a6a4a, 0x2a4a7a])), 0, 0.3, 0.2, parts.userData.torso);   // リュック
        grp.add(parts); break;
      }
      case 'phone': case 'crosser': case 'drifter': {
        const cs = pick([0x6a3030, 0x2a4a3a, 0x504a60, 0x7a6a50, 0x303848, 0x5a5a5a]);
        parts = makePerson({ suit: cs, tie: pick([0x2a2a2a, 0x5a2a6a, 0x2a4a8a]), hair: pick([0x1a1410, 0x5a3a1a, 0x222222]) });
        if (d.k === 'phone') box(0.08, 0.16, 0.02, glow(0x9fd8ff, 1.0), 0, -0.34, -0.08, parts.userData.arms[0].userData.fore);
        if (d.k === 'crosser') box(0.42, 0.3, 0.12, lam(0x3a2414), 0, -0.4, 0, parts.userData.arms[1].userData.fore);   // 鞄
        if (d.k === 'drifter') { parts.userData.tie.material = lam(0xffd23f); }
        grp.add(parts); break;
      }
      case 'pole':
        cyl(0.2, 9, lam(0x9a9a92), 0, 4.5, 0, grp); box(1.8, 0.12, 0.12, lam(0x777770), 0, 7.6, 0, grp);
        signMesh('ほろよい町\n1丁目', 0.42, 1.1, { w: 96, h: 256, bg: '#1a5aa0', fg: '#fff', size: 30 }, grp).position.set(0, 2.2, 0.21);
        break;
      case 'sign': {
        const sm = signMesh(pick(SIGN_TXT), 0.7, 0.9, { w: 192, h: 256, bg: '#fff3d0', fg: '#c4161c', size: 50, border: '#c4161c' }, grp);
        sm.position.set(0, 0.6, 0.12); sm.rotation.x = -0.18;
        box(0.76, 1.1, 0.2, lam(0x5a3a1a), 0, 0.55, -0.02, grp).scale.set(0.76, 1.1, 0.14);
        break;
      }
      case 'trash':
        for (const [x, z, r] of [[-0.3, 0, 0.35], [0.25, 0.1, 0.3], [0, -0.2, 0.32]]) { const b = sph(r, lam(0x1a1c22), x, r * 0.8, z, grp); b.scale.y = r * 0.8; }
        box(0.5, 0.4, 0.4, lam(0xa07a4a), 0.35, 0.2, -0.15, grp);
        break;
      case 'bike': {
        const tor = new THREE.TorusGeometry(0.33, 0.04, 6, 16);
        for (const x of [-0.55, 0.55]) { const w = new THREE.Mesh(tor, lam(0x111111)); w.position.set(x, 0.35, 0); grp.add(w); }
        box(1.1, 0.06, 0.06, lam(0xc4161c), 0, 0.6, 0, grp); box(0.06, 0.5, 0.06, lam(0xc4161c), -0.15, 0.55, 0, grp);
        box(0.5, 0.05, 0.06, lam(0x333333), 0.5, 0.95, 0, grp).rotation.y = Math.PI / 2;
        box(0.3, 0.25, 0.3, lam(0x777777), 0.62, 0.78, 0, grp);
        break;
      }
      case 'fence': {
        const hw = d.hw;
        const stc = document.createElement('canvas'); stc.width = 256; stc.height = 32;
        const x2 = stc.getContext('2d'); for (let i = -2; i < 20; i++) { x2.fillStyle = i % 2 ? '#111' : '#ffd23f'; x2.beginPath(); x2.moveTo(i * 16, 32); x2.lineTo(i * 16 + 16, 32); x2.lineTo(i * 16 + 32, 0); x2.lineTo(i * 16 + 16, 0); x2.fill(); }
        const st = new THREE.CanvasTexture(stc); st.colorSpace = THREE.SRGBColorSpace;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 0.3, 0.08), new THREE.MeshLambertMaterial({ map: st, emissive: 0x222200 }));
        bar.position.y = 0.85; grp.add(bar);
        for (const x of [-hw + 0.1, hw - 0.1]) box(0.08, 0.9, 0.5, lam(0xdddddd), x, 0.45, 0, grp);
        const lamp = sph(0.08, glow(0xff2a2a, 1.4), 0, 1.1, 0, grp); grp.userData.lamp = lamp;
        signMesh('工事中', 0.8, 0.3, { w: 128, h: 48, bg: '#fff', fg: '#111', size: 32 }, grp).position.set(0, 0.45, 0.05);
        break;
      }
      case 'pillar':
        box(0.9, 4.4, 0.9, lam(0xe0dcd0), 0, 2.2, 0, grp);
        box(0.92, 0.6, 0.92, lam(0x2a5aa0), 0, 0.3, 0, grp);
        break;
      case 'bench':
        box(1.8, 0.1, 0.5, lam(0x2a6ab0), 0, 0.45, 0, grp); box(1.8, 0.5, 0.08, lam(0x2a6ab0), 0, 0.75, 0.22, grp);
        for (const x of [-0.7, 0.7]) box(0.08, 0.45, 0.4, lam(0x777777), x, 0.22, 0, grp);
        break;
    }
    grp.position.set(d.x, yb, -d.s);
    if (parts) { grp.rotation.y = Math.PI; poseRun(parts, 0, 0, 0); }   // 人はこちら向き
    scene.add(grp);
    obsMesh.push({ grp, parts, d, idx });
  });

  // ======================= 音（WebAudio 合成） =======================
  let actx = null, master = null, capture = false, sfxQueue = [];
  function ensureAudio() {
    if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      actx = new AC(); master = actx.createGain(); master.gain.value = 0.5; master.connect(actx.destination);
    } catch (e) { actx = null; }
  }
  function tone(ctx, out, when, f, dur, type, vol, f2) {
    const o = ctx.createOscillator(), gn = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, when);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, when + dur);
    gn.gain.setValueAtTime(0.0001, when); gn.gain.exponentialRampToValueAtTime(vol || 0.3, when + 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.connect(gn).connect(out); o.start(when); o.stop(when + dur + 0.05);
  }
  function noise(ctx, out, when, dur, vol, fc, q) {
    const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), ch = buf.getChannelData(0);
    let s = 1234567;
    for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; ch[i] = (s / 1073741823.5 - 1); }
    const src = ctx.createBufferSource(); src.buffer = buf;
    const bf = ctx.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = fc || 1000; bf.Q.value = q || 0.8;
    const gn = ctx.createGain(); gn.gain.setValueAtTime(vol || 0.3, when); gn.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(bf).connect(gn).connect(out); src.start(when);
  }
  // 発車メロディ（オリジナル）：1小節ずつ鳴らす
  const MEL = [659, 784, 880, 1047, 880, 784, 659, 587, 523, 587, 659, 784, 659, 587, 523, 0];
  function renderSfx(ctx, name, args, when, out) {
    out = out || ctx.destination;
    switch (name) {
      case 'ic': tone(ctx, out, when, 2093, 0.08, 'square', 0.12); tone(ctx, out, when + 0.1, 2637, 0.12, 'square', 0.12); break;
      case 'err': tone(ctx, out, when, 196, 0.22, 'sawtooth', 0.18); tone(ctx, out, when + 0.27, 196, 0.32, 'sawtooth', 0.18); break;
      case 'thud': noise(ctx, out, when, 0.25, 0.5, 300, 0.7); tone(ctx, out, when, 140, 0.3, 'sine', 0.4, 50); tone(ctx, out, when + 0.15, 900, 0.5, 'triangle', 0.06, 1400); break;
      case 'step': tone(ctx, out, when, 300 + (args[0] || 0) * 6, 0.05, 'triangle', 0.12); break;
      case 'tick': tone(ctx, out, when, 1400, 0.05, 'square', 0.06); break;
      case 'mel': { const f = MEL[args[0] % MEL.length]; if (f) { tone(ctx, out, when, f, 0.22, 'triangle', 0.1); tone(ctx, out, when, f * 2, 0.12, 'sine', 0.03); } break; }
      case 'door': noise(ctx, out, when, 0.7, 0.25, 2500, 0.5); tone(ctx, out, when, 880, 0.25, 'sine', 0.1); tone(ctx, out, when + 0.3, 698, 0.35, 'sine', 0.1); break;
      case 'whistle': tone(ctx, out, when, 2600, 0.6, 'sine', 0.14, 2500); tone(ctx, out, when, 2650, 0.6, 'sine', 0.06); break;
      // v2.4：扉が閉まる音（チャイム → プシューッ → ガタン）。扉の絵は 0.1〜0.7 秒で閉まる
      case 'doorClose':
        tone(ctx, out, when, 880, 0.25, 'sine', 0.12); tone(ctx, out, when + 0.28, 698, 0.35, 'sine', 0.12);
        noise(ctx, out, when + 0.1, 0.65, 0.3, 3200, 0.4);
        noise(ctx, out, when + 0.7, 0.18, 0.55, 220, 0.8); tone(ctx, out, when + 0.7, 110, 0.22, 'sine', 0.35, 45);
        break;
      // args[0]：鳴らし始めの遅れ（秒）。v2.4 で扉が閉まってから動き出すようにした
      case 'train': { const w = when + (args[0] || 0); noise(ctx, out, w, 2.5, 0.35, 120, 0.6); tone(ctx, out, w, 70, 2.5, 'sawtooth', 0.06, 160); break; }
      case 'win': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ctx, out, when + i * 0.09, f, 0.3, 'triangle', 0.14)); break;
      case 'lose': { const w = when + (args[0] || 0); [392, 370, 349, 262].forEach((f, i) => tone(ctx, out, w + i * 0.25, f, 0.4, 'triangle', 0.13)); break; }
      case 'go': tone(ctx, out, when, 880, 0.12, 'square', 0.1); tone(ctx, out, when + 0.14, 1320, 0.25, 'square', 0.1); break;
      case 'info': tone(ctx, out, when, 1047, 0.1, 'sine', 0.12); tone(ctx, out, when + 0.1, 1568, 0.16, 'sine', 0.12); break;
      case 'call': tone(ctx, out, when, 660, 0.12, 'triangle', 0.08, 880); tone(ctx, out, when + 0.14, 880, 0.18, 'triangle', 0.08, 700); break;   // 「お兄さ〜ん」
      case 'sigh': tone(ctx, out, when, 494, 0.35, 'triangle', 0.09, 330); tone(ctx, out, when + 0.32, 415, 0.5, 'triangle', 0.08, 262); break;   // v2.2：がっかり（下がる2音）
      case 'caught': tone(ctx, out, when, 520, 0.18, 'square', 0.1, 380); tone(ctx, out, when + 0.2, 380, 0.3, 'square', 0.1, 300); break;
    }
  }
  function sfx(name, ...args) {
    if (capture) { sfxQueue.push({ name, args }); return; }
    if (!actx || actx.state !== 'running') return;
    try { renderSfx(actx, name, args, actx.currentTime + 0.01, master); } catch (e) { /* 音が鳴らなくてもゲームは続ける */ }
  }

  // ---- v2.4：BGM（オリジナル・WebAudio 合成）。スタートから鳴らし、発車・滑り込みで止める ----
  // 150BPM の8分音符で4小節ループ（Am - F - G - E）。先読み 0.25 秒ぶんずつ予約して鳴らす
  const BGM_STEP = 0.2;
  const BGM_BASS = [45, 41, 43, 40];   // 各小節のルート（MIDI）
  const BGM_LEAD = [76, 0, 81, 0, 79, 76, 74, 76, 72, 0, 77, 0, 76, 72, 69, 72, 74, 0, 79, 0, 77, 74, 71, 74, 71, 0, 76, 0, 80, 0, 83, 0];
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  function renderBgmStep(ctx, i, when, out) {
    const st = i % 32, beat = st % 8, root = BGM_BASS[Math.floor(st / 8)];
    tone(ctx, out, when, mtof(root + (beat % 2 ? 12 : 0)), 0.17, 'square', 0.07);           // ベース（オクターブで刻む）
    if (BGM_LEAD[st]) tone(ctx, out, when, mtof(BGM_LEAD[st]), 0.19, 'triangle', 0.11);   // メロディ
    if (beat % 2 === 0) tone(ctx, out, when, 150, 0.12, 'sine', 0.22, 45);                // キック（4つ打ち）
    else noise(ctx, out, when, 0.05, 0.08, 7000, 1.2);                                     // ハイハット（裏拍）
  }
  // ---- v2.4：発車ベル（ジリリリ…）。ハンマーが毎秒約22回ベルを打つ音を、打つたびに予約する ----
  const BELL_STEP = 0.045;
  function renderBellStrike(ctx, i, when, out) {
    const v = i % 2 ? 0.07 : 0.1;
    tone(ctx, out, when, 1210, 0.07, 'sine', v); tone(ctx, out, when, 3020, 0.05, 'sine', v * 0.6); tone(ctx, out, when, 4630, 0.04, 'sine', v * 0.35);
  }
  // 状態は actx の有無と無関係に持つ（音が出せない環境・テストでも state() で確かめられる）
  const loopSnd = { bgm: { on: false, gain: null, next: 0, i: 0 }, bell: { on: false, gain: null, next: 0, i: 0 } };
  const BGM_VOL = 0.5, BGM_DUCK = 0.15, BELL_VOL = 1, BELL_DUCK = 0.35;
  function loopStart(name) {
    const L0 = loopSnd[name]; loopStop(name, 0.01);
    L0.on = true; L0.i = 0;
    if (capture) sfxQueue.push({ name: name + 'Start', args: [] });
    if (!actx) return;
    L0.gain = actx.createGain(); L0.gain.gain.value = name === 'bgm' ? BGM_VOL : BELL_VOL; L0.gain.connect(master);
    L0.next = actx.currentTime + 0.05;
  }
  function loopStop(name, fade) {
    const L0 = loopSnd[name];
    if (L0.on && capture) sfxQueue.push({ name: name + 'Stop', args: [] });
    L0.on = false;
    const gn = L0.gain; L0.gain = null;
    if (gn && actx) { try { gn.gain.setTargetAtTime(0, actx.currentTime, fade || 0.15); setTimeout(() => gn.disconnect(), 2000); } catch (e) { /* 無視 */ } }
  }
  function loopVol(name, v) { const gn = loopSnd[name].gain; if (gn && actx) gn.gain.setTargetAtTime(v, actx.currentTime, 0.2); }
  function pumpLoops() {
    if (!actx || actx.state !== 'running') return;
    const now = actx.currentTime, ahead = now + 0.25;
    for (const [name, step, fn] of [['bgm', BGM_STEP, renderBgmStep], ['bell', BELL_STEP, renderBellStrike]]) {
      const L0 = loopSnd[name];
      if (!L0.on) continue;
      if (!L0.gain) { L0.gain = actx.createGain(); L0.gain.gain.value = name === 'bgm' ? BGM_VOL : BELL_VOL; L0.gain.connect(master); L0.next = now + 0.05; }
      if (L0.next < now) L0.next = now + 0.02;   // タブが裏に回っていた等で遅れたら、今から鳴らし直す
      try { while (L0.next < ahead) { fn(actx, L0.i, L0.next, L0.gain); L0.next += step; L0.i++; } } catch (e) { L0.on = false; }
    }
  }
  // ---- v2.4：駅の放送（ブラウザの音声合成 speechSynthesis。外部ファイルは使わない）。字幕も出す ----
  const ANNOUNCE_TEXT = 'まもなく、電車が発車します。駆け込み乗車は、おやめください。';
  let announceT = -1;   // 放送を始めた vt（-1＝まだ）
  const synth = window.speechSynthesis || null;
  function jaVoice() { if (!synth) return null; const vs = synth.getVoices(); return vs.find(v => /^ja(-|_|$)/i.test(v.lang)) || null; }
  if (synth) try { synth.getVoices(); } catch (e) { /* 声の一覧の読み込みを先に始めておく */ }
  function unlockSpeech() {   // iOS Safari はユーザー操作の中で一度 speak しないと、後から喋れない
    if (!synth || unlockSpeech.done) return; unlockSpeech.done = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'ja-JP'; synth.speak(u); } catch (e) { /* 無視 */ }
  }
  function announce() {
    announceT = vt;
    if (capture) { sfxQueue.push({ name: 'announce', args: [ANNOUNCE_TEXT] }); return; }
    if (!synth || manual) return;
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(ANNOUNCE_TEXT);
      u.lang = 'ja-JP'; const v = jaVoice(); if (v) u.voice = v;
      u.rate = 1.1; u.pitch = 1.15; u.volume = 1;
      u.onstart = () => loopVol('bell', BELL_DUCK);       // 放送が聞こえるようにベルを下げる
      u.onend = u.onerror = () => loopVol('bell', BELL_VOL);
      synth.speak(u);
    } catch (e) { /* 喋れなくても字幕は出る */ }
  }
  function stopStation() { loopStop('bell', 0.05); if (synth) try { synth.cancel(); } catch (e) { /* 無視 */ } }
  function stopAllLoops() { loopStop('bgm', 0.3); stopStation(); }

  // ======================= 入力 =======================
  let drag = null;
  function stageSize() { return { w: stage.clientWidth, h: stage.clientHeight }; }
  function touchDown(x, y) {
    ensureAudio();
    if (g.phase !== 'play') return;
    drag = { x0: x, px0: g.p.x };
    // 階段：タップした位置の側へよける（画面中央＝そのまま、左端＝左へ最大1.4m）
    let steer = null;
    if (g.sub === 'climb' && g.route === 'stairs' && x != null) { const { w } = stageSize(); steer = (x - w / 2) / (w * 0.4); }
    const r = L.tap(g, rng, steer);
    tapPulse = 1;
    if (r === 'step') stairRate += 1;
    if (g.sub === 'gate') icCard.visible = true;
    flushEvents();
  }
  function touchMove(x, y) {
    if (!drag || g.phase !== 'play') return;
    const { w } = stageSize();
    L.setTargetX(g, drag.px0 + (x - drag.x0) / (w * 0.55) * (CFG.halfWidth * 2));
  }
  function touchUp() { drag = null; if (!(g.sub === 'climb' && g.route === 'stairs')) L.setTargetX(g, null); }
  function toLocal(e) { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  stage.addEventListener('pointerdown', e => { if (e.target.closest('.panel')) return; e.preventDefault(); stage.setPointerCapture && stage.setPointerCapture(e.pointerId); touchDown(...toLocal(e)); });
  stage.addEventListener('pointermove', e => { touchMove(...toLocal(e)); });
  stage.addEventListener('pointerup', e => touchUp(...toLocal(e)));
  stage.addEventListener('pointercancel', e => touchUp(...toLocal(e)));
  const keys = { left: false, right: false };
  function key(code, down, repeat) {
    if (code === 'ArrowLeft' || code === 'KeyA') keys.left = down;
    else if (code === 'ArrowRight' || code === 'KeyD') keys.right = down;
    else if (down && !repeat && (code === 'Space' || code === 'ArrowUp' || code === 'KeyW')) {
      if (g.phase === 'play') { touchDown(stage.clientWidth / 2, stage.clientHeight / 2); touchUp(); }
      return;
    } else if (down && !repeat && code === 'Enter') {
      if (g.phase === 'title' || (g.phase === 'result' && resultShown)) startGame();
      return;
    }
    if (g.phase === 'play') L.setKeyDir(g, (keys.right ? 1 : 0) - (keys.left ? 1 : 0));
  }
  window.addEventListener('keydown', e => { if (/Arrow|Space/.test(e.code)) e.preventDefault(); ensureAudio(); key(e.code, true, e.repeat); });
  window.addEventListener('keyup', e => key(e.code, false));
  $('startBtn').addEventListener('click', () => { ensureAudio(); unlockSpeech(); startGame(); });
  $('retryBtn').addEventListener('click', () => { ensureAudio(); unlockSpeech(); startGame(); });
  $('titleBtn').addEventListener('click', () => toTitle());

  function startGame() {
    L.start(g);
    vt = 0; shakeT = 0; popup = null; jamEndT = -1; gateFlashT = -1; gateNgT = -1; stairRate = 0;
    resultShown = false; newBest = false; drag = null; keys.left = keys.right = false;
    icCard.visible = false;
    for (const d of doors) d.open = 1;
    train.position.z = 0;
    $('title').classList.remove('on'); $('result').classList.remove('on'); $('hud').classList.add('on');
    showPopup('スタート！', 'info', 1.0);
    sfx('go');
    stopStation(); announceT = -1; announceAt = -1; lastTick = -1; melIdx = -1;
    loopStart('bgm');   // v2.4：スタートから BGM
    flushEvents();
    draw();
  }
  function toTitle() {
    g = L.createGame(); resultShown = false; stopAllLoops(); announceT = -1; announceAt = -1;
    $('result').classList.remove('on'); $('hud').classList.remove('on'); $('title').classList.add('on');
    updateBestTitle(); draw();
  }
  function updateBestTitle() { $('bestTitle').textContent = best != null ? `ベスト：残り ${best.toFixed(1)} 秒で滑り込み` : ''; }

  // ======================= イベント処理 =======================
  const HIT_TEXT = {
    thug: 'からまれた！\n−3秒', tout: 'キャッチに捕まった！\n「一杯だけ！」−3秒', sleeper: '寝てる人に\nつまずいた！ −3秒',
    vomit: 'うわっ、踏んだ！\nすべった −3秒',
    trio: '3人組に\nぶつかった！ −3秒', phone: 'スマホの人と\nぶつかった！ −3秒', crosser: '横切る人と\nぶつかった！ −3秒', drifter: 'ふらっと出てきた人と\nぶつかった！ −3秒', down: '降りてくる人と\nぶつかった！ −3秒', liner: '列に突っ込んだ！\n−3秒', oncoming: '人とぶつかった！\n−3秒',
  };
  // v2.2：女性専用車両の前を走るときの心情（README に記録）
  const LADIES_TEXT = { 1: '女性専用車両…！', 2: '開いてるのに\n乗れない…' };
  const LADIES_RESULT = '電車には着いたのに…\n目の前は女性専用車両だった';
  function showPopup(text, cls, dur) { popup = { text, cls, t0: vt, dur: dur || 1.2 }; }
  let lastTick = -1, melIdx = -1, announceAt = -1;
  function flushEvents() {
    for (const e of g.events) {
      events.push(e);
      switch (e.type) {
        case 'hit': sfx(e.kind === 'tout' ? 'caught' : 'thud'); shakeT = e.kind === 'tout' ? 0.15 : 0.4; showPopup(HIT_TEXT[e.kind] || (L.PEOPLE[e.kind] ? 'ドテッ！\n−3秒' : 'ガツン！\n−3秒'), 'bad', 1.6); break;
        case 'call': sfx('call'); break;
        case 'gateReady': sfx('info'); break;
        case 'gateOk': sfx('ic'); gateFlashT = vt; showPopup('ピッ！ 通過！', 'good', 0.9); break;
        case 'gateNg': sfx('err'); gateNgT = vt; showPopup(e.reason === 'early' ? '早すぎ！ エラー\n−3秒' : 'タッチし直してください\n−3秒', 'bad', 1.6); break;
        case 'route': sfx('info'); showPopup(e.route === 'stairs' ? '階段ルート！\n連打の準備！' : 'エスカレーター\nルート', 'info', 1.2); break;
        case 'climb': if (g.route === 'stairs') showPopup('タップ連打！\n降りてくる人に注意', 'info', 1.1); break;
        case 'jam': showPopup('前の人が\n詰まってる…', 'bad', 2.0); break;
        case 'jamEnd': jamEndT = vt; break;
        case 'platform': sfx('info'); showPopup('ホームだ！\n電車はこの先！', 'info', 1.3); break;
        // v2.3：混雑モード ON のときだけ表示を差し替える（OFF は v2.2 と同じ「ホームだ！」のまま）。判定に使った残り秒数をそのまま出す
        case 'crowd': if (e.on) showPopup(`ホームだ！ 残り${e.timeDisp}秒\n…でも人が多い！`, 'info', 1.9); break;
        case 'squeeze': if (!popup || vt - popup.t0 > popup.dur || popup.cls === 'squeeze') showPopup('すみません、\n通ります…！', 'squeeze', 0.9); break;
        case 'step': sfx('step', Math.floor(g.climb.c)); break;
        case 'ladies': sfx('sigh'); showPopup(LADIES_TEXT[e.stage] || '', 'sad', e.stage === 1 ? 1.9 : 1.7); break;   // v2.2：心情表示（進行は止めない）
        case 'board': stopAllLoops(); sfx('door'); sfx('win'); showPopup('滑り込み！', 'good', 1.6); break;
        // v2.4：ベルと放送を止める → 笛と扉が閉まる音 → 閉まりきってから電車が動き出す（絵は draw、1.3秒から）
        case 'depart': popup = null; stopAllLoops(); sfx('whistle'); sfx('doorClose'); sfx('train', 1.3); sfx('lose', 2.0); break;
        case 'result': onResult(); break;
      }
    }
    g.events = [];
  }
  function onResult() {
    const r = g.result; resultShown = true;
    const el = $('result');
    el.classList.toggle('win', r.success); el.classList.toggle('lose', !r.success);
    const st = g.stats;
    const route = g.route === 'stairs' ? '階段' : g.route === 'escalator' ? 'エスカレーター' : '—';
    if (r.success) {
      $('resTitle').textContent = '滑り込み成功！';
      $('resLine').textContent = `発車まで 残り ${r.timeDisp} 秒`;
      $('resFare').textContent = '0円';
      $('resCalc').textContent = '終電で帰れる！ 運賃だけで済んだ';
      const v = parseFloat(r.timeDisp);
      newBest = best == null || v > best;
      if (newBest) { best = v; saveBest(v); }
      $('resBest').textContent = newBest ? 'ベスト更新！' : `ベスト：残り ${best.toFixed(1)} 秒`;
    } else {
      $('resTitle').textContent = '終電、行っちゃった…';
      $('resLine').textContent = `電車まで あと ${r.remainM} m`;
      $('resFare').textContent = L.yen(r.fare);
      $('resCalc').textContent = `自宅まで深夜料金 ${L.yen(CFG.taxi.homeFare)} ＋ 駅まで残り${r.remainM}m×${CFG.taxi.perMeter}円`;
      $('resBest').textContent = best != null ? `ベスト：残り ${best.toFixed(1)} 秒` : '';
    }
    // v2.2：女性専用車両の横で時間切れ（電車には着いているのに乗れずに終わった）ときだけ悔しさの一文
    const ladLost = !r.success && !!r.atLadies;
    $('resLadies').textContent = ladLost ? LADIES_RESULT : '';
    $('resLadies').style.display = ladLost ? '' : 'none';
    $('resStats').textContent = `衝突 ${st.collisions}回 ／ 改札エラー ${st.gateFails}回 ／ ルート：${route}`;
    el.classList.add('on');
  }

  // ======================= 更新 =======================
  function update(dt) {
    vt += dt;
    const prevLeft = g.timeLeft;
    L.update(g, dt, rng);
    // 残り10秒からのカウント音、残り15秒から発車メロディ
    if (g.phase === 'play') {
      const sec = Math.ceil(g.timeLeft);
      if (g.timeLeft <= 10 && sec !== lastTick) { lastTick = sec; sfx('tick'); }
      // v2.4：残り10秒以下でホームにいたら発車ベル（以後は発車メロディの代わりに鳴り続ける）＋駅の放送
      if (g.timeLeft <= 10 && !loopSnd.bell.on && announceT < 0 && L.areaOf(g) === 'ホーム') {
        loopStart('bell'); loopVol('bgm', BGM_DUCK); announceAt = vt + 0.6;
      }
      if (announceAt >= 0 && vt >= announceAt) { announceAt = -1; announce(); }
      if (g.timeLeft <= 15 && !loopSnd.bell.on) {
        const beat = Math.floor((15 - g.timeLeft) / 0.25);
        if (beat !== melIdx) { melIdx = beat; sfx('mel', beat); }
      } else if (g.timeLeft > 15) melIdx = -1;
    }
    stairRate = Math.max(0, stairRate - dt * stairRate * 1.5);
    tapPulse = Math.max(0, tapPulse - dt * 6);
    if (shakeT > 0) shakeT -= dt;
    if (g.sub !== 'gate') icCard.visible = false;
    flushEvents();
    pumpLoops();
    if (prevLeft > 0 && g.timeLeft === 0) { /* depart 演出は draw で */ }
  }

  // ======================= 描画 =======================
  const camPos = new THREE.Vector3(0, 3, 6), camLook = new THREE.Vector3();
  let runPh = 0;
  function draw() {
    const p = g.p, phase = g.phase;
    const heroY = p.y;
    hero.position.set(p.x, heroY, -p.s);
    hero.rotation.set(0, 0, 0);
    hero.userData.hips.rotation.set(0, 0, 0);
    stars.visible = false;
    const U = hero.userData;
    // ---- 主人公のポーズ ----
    if (phase === 'title') {
      poseRun(hero, 0, 0.0, 0); U.head.rotation.x = 0.1;
    } else if (phase === 'board') {
      // 開いている扉へ横っ飛びで飛び込む → 車内に着地してガッツポーズ → 背後で全部の扉が閉まる
      const bx0 = p.boardX != null ? p.boardX : p.x;
      const k = Math.min(1, g.endT / 0.55), e = 1 - (1 - k) * (1 - k);
      hero.position.x = bx0 + (TX - 0.8 - bx0) * e;
      hero.position.y = heroY + Math.sin(Math.PI * k) * 0.7 + (k >= 1 ? 0.12 : 0.12 * k);
      hero.position.z = -doorS;
      hero.rotation.y = -Math.PI / 2 * Math.min(1, g.endT / 0.25);
      poseRun(hero, 0, 0, 0);
      if (k < 1) {
        U.torso.rotation.x = 0.7; U.legs[0].rotation.x = 0.9; U.legs[1].rotation.x = -0.6;   // 前のめりのダイブ
        U.arms[0].rotation.x = -2.8; U.arms[1].rotation.x = -2.4;
      } else {
        const t2 = g.endT - 0.55;
        hero.rotation.y = -Math.PI / 2 + Math.min(1, t2 / 0.35) * Math.PI;                 // 振り返ってホーム側を向く
        U.arms[0].rotation.x = -2.9; U.arms[0].rotation.z = -0.3; U.arms[1].rotation.x = -0.4;  // ガッツポーズ
        U.hips.position.y = 0.92 - Math.max(0, 0.25 - t2) * 1.2;                               // 着地でしゃがむ
      }
    } else if (phase === 'depart' || (phase === 'result' && !g.result.success)) {
      poseRun(hero, 0, 0, 0);
      U.torso.rotation.x = -0.6; U.head.rotation.x = -0.5; U.hips.position.y = 0.55;  // 膝から崩れる
      U.legs[0].rotation.x = -1.4; U.legs[1].rotation.x = -1.4;
      U.legs[0].userData.shin.rotation.x = 1.6; U.legs[1].userData.shin.rotation.x = 1.6;
      U.arms[0].rotation.x = 0.2; U.arms[1].rotation.x = 0.2;
    } else if (phase === 'result' && g.result.success) {
      poseRun(hero, 0, 0, 0); hero.position.set(TX - 0.8, heroY + 0.12, -doorS); hero.rotation.y = Math.PI / 2;
      U.arms[0].rotation.x = -2.9; U.arms[0].rotation.z = -0.3;
    } else if (g.sub === 'fall' && p.hitKind === 'tout') {
      // キャッチに捕まった：倒れずに腕をつかまれて足止め。首を振って断る
      poseRun(hero, 0, 0, 0);
      const side = Math.sign(L.OBSTACLES[p.hitIdx].x) || 1;
      U.arms[side > 0 ? 1 : 0].rotation.z = side * 0.9; U.arms[side > 0 ? 1 : 0].rotation.x = -0.3;
      U.head.rotation.y = Math.sin(vt * 12) * 0.5;
      U.torso.rotation.z = -side * 0.15;
      hero.position.x = p.x + Math.sin(vt * 20) * 0.03;
    } else if (g.sub === 'fall') {
      const ft = p.fallT, F = L.fallDur(g);
      poseRun(hero, 0, 0, 0);
      let tilt;
      if (ft < 0.25) tilt = ft / 0.25; else if (ft < F - 0.6) tilt = 1; else tilt = Math.max(0, 1 - (ft - (F - 0.6)) / 0.5);
      hero.rotation.x = tilt * Math.PI / 2 * 0.92;   // 跳ね返されて仰向けに
      hero.position.y = heroY + tilt * 0.15;
      hero.position.z = -p.s + tilt * 0.5;
      U.arms[0].rotation.x = -2.8 * tilt; U.arms[1].rotation.x = -2.4 * tilt;
      U.legs[0].rotation.x = 0.3 * tilt;
      stars.visible = ft > 0.25 && ft < F - 0.4;
      stars.position.set(p.x, heroY + 0.55, -p.s + 2.1);
      stars.rotation.y = vt * 5;
    } else if (g.sub === 'gate') {
      poseRun(hero, 0, 0, 0);
      const gt = g.gate;
      if (gt.state === 'error') { U.head.rotation.y = Math.sin(vt * 14) * 0.4; U.arms[0].rotation.x = -0.4; }
      else { U.arms[0].rotation.x = -0.6 - tapPulse * 0.9; U.arms[0].rotation.z = 0.25; }
    } else if (g.sub === 'climb') {
      if (g.route === 'stairs') {
        const ph = g.climb.c / CFG.stairs.stepLen * Math.PI;
        poseRun(hero, ph, 0.9, 0.35);
      } else { poseRun(hero, 0, 0, 0); U.head.rotation.x = 0.1; }
      hero.position.y = heroY + (g.route === 'stairs' ? 0 : 0.05);
    } else {
      runPh += 0; const ph = p.s * 0.95;
      poseRun(hero, ph, Math.min(1, p.v / CFG.runSpeed) * 1.0 + 0.05, 0.25 * Math.min(1, p.v / CFG.runSpeed));
      if (g.squeeze) { U.torso.rotation.y = 0.75; U.arms[0].rotation.x = -0.9; U.arms[0].rotation.z = 0.5; }   // v2.3：肩をすぼめて体を斜めにすり抜ける
      // 無敵中は点滅
      hero.visible = !(p.invuln > 0 && Math.floor(vt * 16) % 2 === 0);
    }
    if (!(phase === 'result' && g.result.success) && !(g.sub === 'run' && phase === 'play' && p.invuln > 0)) hero.visible = true;
    if (phase === 'result' && g.result.success) hero.visible = true;   // v2：成功画面の背後でも車内に立っている
    flyTie.rotation.x = -0.6 - Math.sin(vt * 18) * 0.25 * Math.min(1, p.v / 6);
    heroShadow.position.set(hero.position.x, heroY + 0.02, -p.s); heroShadow.visible = hero.visible && g.sub !== 'climb';

    // ---- 障害物 ----
    for (const m of obsMesh) {
      const o = g.obs[m.idx];
      const near = !o.off && Math.abs(o.s - p.s) < 130;   // v2.3：混雑モードの人は ON になるまで（OFF なら最後まで）出さない
      m.grp.visible = near;
      if (!near) continue;
      const yb = m.d.s > CFG.climbEnd ? PY : 0;
      m.grp.position.set(o.x, yb, -o.s);
      if (m.parts && m.d.k === 'sleeper') {
        // 寝ている：寝息で胸が上下。ぶつかられると上体を起こす
        const pu = m.parts.userData;
        poseRun(m.parts, 0, 0, 0);
        pu.arms[0].rotation.x = -2.6; pu.arms[1].rotation.x = 0.4; pu.legs[1].rotation.x = 0.5; pu.legs[1].userData.shin.rotation.x = 0.9;
        pu.torso.scale.z = 1 + Math.sin(vt * 2.2 + m.d.s) * 0.06;
        if (o.hit) { pu.torso.rotation.x = 0; m.grp.userData.lay.rotation.z = -Math.min(1, o.hitT / 0.4) * 0.5; }
        m.grp.userData.zz.position.y = 0.8 + (vt * 0.4 % 0.5);
        m.grp.userData.zz.visible = !o.hit;
        m.grp.rotation.y = 0;
      } else if (m.parts && m.d.k === 'vomit') {
        // うずくまって吐いている：背中を丸め、片手を壁に。肩が小さく揺れる
        const pu = m.parts.userData, side = Math.sign(m.d.x) || 1;
        poseRun(m.parts, 0, 0, 0);
        pu.hips.position.y = 0.5; pu.legs[0].rotation.x = -1.5; pu.legs[1].rotation.x = -1.3;
        pu.legs[0].userData.shin.rotation.x = 2.2; pu.legs[1].userData.shin.rotation.x = 2.0;
        pu.torso.rotation.x = 0.95 + Math.sin(vt * 7) * 0.06;
        pu.arms[0].rotation.x = -0.6; pu.arms[1].rotation.x = -0.2;
        pu.arms[side > 0 ? 0 : 1].rotation.z = side * 1.0;    // 壁に手をつく
        pu.head.rotation.x = 0.5;
        m.grp.userData.wav.position.y = 0.45 + Math.sin(vt * 3) * 0.05;
        m.grp.rotation.y = 0; m.parts.rotation.y = Math.PI + side * 0.6;   // 道の外側を向く
        if (o.hit) { m.parts.rotation.z = -side * Math.min(1, o.hitT / 0.3) * 0.5; }
      } else if (m.parts && m.d.k === 'tout') {
        // キャッチ：遠くでは店先で待つ。近づくと手を振り、チラシを差し出して寄ってくる。捕まえたら腕をつかむ
        const pu = m.parts.userData;
        const act = o.active && !o.hit;
        poseRun(m.parts, act ? vt * 8 : 0, act ? 0.45 : 0, 0);
        if (act) { pu.arms[0].rotation.x = -2.3 + Math.sin(vt * 10) * 0.5; pu.arms[1].rotation.x = -1.3; pu.torso.rotation.x = 0.15; }
        else if (o.hit && o.hitT < CFG.fallTime) { pu.arms[0].rotation.x = -1.4; pu.arms[1].rotation.x = -1.2; pu.torso.rotation.x = 0.35; pu.head.rotation.x = 0.2; }   // 「一杯だけ！」とおじぎ
        else { pu.arms[1].rotation.x = -0.7; }
        m.grp.rotation.y = Math.PI + (act ? Math.atan2(p.x - o.x, 2) * 0.6 : 0);
        if (o.hit && o.hitT < CFG.fallTime) {
          // 捕まえている間は主人公の横にぴったり付いて腕をつかむ
          const side = Math.sign(m.d.x) || 1;
          m.grp.position.set(p.x + side * 0.62, 0, -p.s - 0.15); m.grp.rotation.y = Math.PI - side * Math.PI / 2 * 0.8;
        }
        m.grp.userData.bub.visible = act || (o.hit && o.hitT < CFG.fallTime);
        m.grp.userData.bub.scale.set(1.5 + Math.sin(vt * 9) * 0.04, 0.75, 1);
      } else if (m.parts) {
        const pu = m.parts.userData;
        if (o.hit) {
          const k = Math.min(1, o.hitT / 0.3);
          poseRun(m.parts, 0, 0, 0);
          m.parts.rotation.x = -k * 1.2;  // 後ろにのけぞって尻もち
          pu.hips.position.y = 0.92 - k * 0.45;
        } else if (m.d.k === 'drunk') {
          poseRun(m.parts, vt * 3 + m.d.ph, 0.35, 0);
          pu.torso.rotation.z = Math.sin(vt * m.d.w + m.d.ph) * 0.35;
          pu.arms[0].rotation.x = -1.0 + Math.sin(vt * 2) * 0.4; pu.head.rotation.z = Math.sin(vt * 1.7) * 0.3;
        } else if (m.d.k === 'thug') {
          poseRun(m.parts, 0, 0, 0);
          const act = o.active ? 1 : 0;
          pu.arms[0].rotation.z = -1.1 * act - 0.15; pu.arms[1].rotation.z = 1.1 * act + 0.15;
          pu.legs[0].rotation.z = -0.15; pu.legs[1].rotation.z = 0.15;
          pu.torso.rotation.x = act * 0.15 + Math.sin(vt * 4) * 0.04;
        } else if (m.d.k === 'walker') {
          poseRun(m.parts, vt * 6 + m.d.ph, 0.5, 0);
          const vx = Math.cos(m.d.w * g.t + m.d.ph);
          m.grp.rotation.y = vx > 0 ? -Math.PI / 2 : Math.PI / 2;
        } else if (m.d.k === 'liner' || m.d.k === 'oncoming') {
          const walking = o.t0 >= 0;
          poseRun(m.parts, walking ? vt * 6 + m.d.s : 0, walking ? 0.5 : 0, 0);
          if (m.d.k === 'liner') pu.arms[0].rotation.x = -1.1;   // 列：スマホを見ながら奥へ歩く
        } else if (m.d.k === 'trio') {
          // ゆっくり歩きながら、となりの人の方へ顔を向けてしゃべる。真ん中の人は身ぶり
          const walking = o.t0 >= 0;
          poseRun(m.parts, walking ? vt * 4.2 + m.d.m * 1.3 : 0, walking ? 0.32 : 0, 0);
          pu.head.rotation.y = m.d.m === 0 ? -0.5 : m.d.m === 2 ? 0.5 : Math.sin(vt * 1.3) * 0.5;
          if (m.d.m === 1) { pu.arms[0].rotation.x = -1.2 + Math.sin(vt * 5) * 0.35; pu.arms[0].userData.fore.rotation.x = -1.0; }
          if (m.grp.userData.bub) m.grp.userData.bub.visible = o.s - p.s > 2.5;
        } else if (m.d.k === 'crosser' || m.d.k === 'drifter') {
          const moving = o.t0 >= 0 && Math.abs(o.x - m.d.x) < m.d.reach - 1e-6;
          poseRun(m.parts, moving ? vt * (m.d.k === 'crosser' ? 6 : 3.5) + m.d.s : 0, moving ? (m.d.k === 'crosser' ? 0.5 : 0.3) : 0, 0);
          if (m.d.k === 'drifter') { pu.head.rotation.x = -0.35; pu.torso.rotation.z = Math.sin(vt * 1.6 + m.d.s) * 0.12; }   // 発車標を見上げながらふらっと
          else pu.arms[0].rotation.x = -0.3;
        } else if (m.d.k === 'staff') {
          poseRun(m.parts, 0, 0, 0); pu.arms[1].rotation.x = -2.4 + Math.sin(vt * 3) * 0.2;
        } else {
          poseRun(m.parts, 0, 0, 0); pu.arms[0].rotation.x = -1.2; pu.head.rotation.x = 0.35;   // スマホを見ている
        }
        if (!o.hit && m.d.k !== 'walker') {
          let ry = m.d.k === 'liner' || m.d.k === 'trio' ? 0 : Math.PI;
          if (m.d.k === 'phone' && m.d.x > 0) ry = -Math.PI / 2;                       // 乗車位置で線路の方を向いて並ぶ
          if ((m.d.k === 'crosser' || m.d.k === 'drifter') && o.t0 >= 0) ry = m.d.vx < 0 ? Math.PI / 2 : -Math.PI / 2;   // 歩く向き
          if (m.d.k === 'drifter' && o.t0 >= 0) ry = Math.PI + (m.d.vx < 0 ? 0.9 : -0.9);
          m.grp.rotation.y = ry;
        }
      } else if (o.hit) {
        m.grp.rotation.z = Math.min(1, o.hitT / 0.2) * 0.12;
      }
      if (m.grp.userData.lamp) m.grp.userData.lamp.visible = Math.floor(vt * 3) % 2 === 0;
    }

    // ---- 改札機 ----
    const gt = g.gate;
    const myLane = flaps.reduce((a, b) => Math.abs(a.lc - p.x) < Math.abs(b.lc - p.x) ? a : b);
    for (const f of flaps) {
      const open = (f === myLane && (gt.state === 'open' || gt.passed)) ? Math.min(1, (gt.passed ? 1 : gt.openT / CFG.gate.openTime)) : 0;
      f.pair[0].position.x = f.lc - 0.36 - open * 0.3; f.pair[1].position.x = f.lc + 0.36 + open * 0.3;
      f.pair[0].scale.x = f.pair[1].scale.x = 0.42 * (1 - open * 0.7);
    }
    for (const gm of gateMachines) {
      const err = gt.state === 'error' && Math.abs(gm.userData.x - p.x) < 0.7;
      gm.userData.lamp.material = err ? glowRed : glowGreen;
      gm.userData.pad.material = (gt.state === 'open' && Math.abs(gm.userData.x - p.x) < 0.7) ? glowWhite : glowBlue;
    }

    // ---- エスカレーター・詰まる人 ----
    escTex.offset.y = -vt * 0.4;
    {
      const e = CFG.esc;
      let jc = e.jamAt + 0.9;
      if (jamEndT >= 0) jc += (vt - jamEndT) * 3.0;
      jc = Math.min(jc, CL + 6);
      const jy = Math.min(RISE, RISE * jc / CL);
      jammer.position.set(1.6, jy + 0.05, -(C0 + jc));
      jammer.visible = (g.route !== 'stairs') && p.s > CFG.gate.s && jc < CL + 5;
      poseRun(jammer, jamEndT >= 0 ? vt * 8 : 0, jamEndT >= 0 ? 0.8 : 0, 0);
      jammer.rotation.y = 0;
      for (const r of riders) {
        const rc = jc + r.userData.dc, ry = Math.min(RISE, RISE * rc / CL);
        r.position.set(1.6, ry + 0.05, -(C0 + rc));
        r.visible = p.s > CFG.gate.s - 40 && rc < CL + 4;
      }
    }
    // ---- 階段を降りてくる人 ----
    {
      const onSt = L.onStairs(g);
      // 階段に入る前も、入ったときの位置へ向かって降りてきているように見せる（τ を負に外挿）
      const tau = onSt || (g.sub === 'run' && p.s >= CFG.climbEnd) ? g.climb.t : -Math.max(0, CFG.climb.start - p.s) / Math.max(4, p.v || CFG.runSpeed);
      for (let i = 0; i < downMesh.length; i++) {
        const mm = downMesh[i], st = g.down[i], d = CFG.stairs.down[i];
        const c = st.hit ? st.c : L.downPos(d, tau);
        const vis = p.s > CFG.forkS - 60 && c > -1 && c < CL + 6 && !(g.route === 'escalator');
        mm.visible = vis; if (!vis) continue;
        const cy = c >= CL ? RISE : Math.max(0, RISE * c / CL);
        mm.position.set(st.x, cy, -(C0 + Math.max(0, c)));
        if (st.hit) {
          poseRun(mm, 0, 0, 0); const k = Math.min(1, st.hitT / 0.3);
          mm.userData.hips.position.y = 0.92 - k * 0.45; mm.userData.torso.rotation.x = -k * 0.6;
        } else {
          poseRun(mm, vt * 7 + i, 0.55, -0.15);   // 足早に降りてくる（少し反り気味）
          mm.userData.head.rotation.x = 0.25;      // 足元を見ている
        }
        mm.rotation.y = Math.PI;
      }
    }
    // ---- 壁際の人混み（見た目だけ） ----
    for (const c of crowd) {
      const cs = -c.pp.position.z, near = cs > p.s + 1.0 && cs < p.s + 120;   // カメラの真横に来た人は消す（画面を大きくふさがない）
      c.pp.visible = near;
      if (near && c.walk) poseRun(c.pp, vt * 5 + c.ph, 0.35, 0);
    }

    // ---- ドア・電車 ----
    if (phase === 'board' || (phase === 'result' && g.result.success)) {
      // 飛び込んで着地した後、全部の扉がいっせいに閉まる（滑り込み成功）
      const t = phase === 'board' ? g.endT : CFG.boardTime;
      const k = Math.max(0, Math.min(1, (t - 1.0) / 0.5));
      for (const d of doors) d.open = 1 - k;
      train.position.z = 0;
    } else if (phase === 'depart' || (phase === 'result' && !g.result.success)) {
      const t = phase === 'depart' ? g.endT : CFG.departTime;
      // v2.4：扉は 0.1〜0.7 秒で閉まり（音の「ガタン」と同時）、1.3 秒から動き出す（v2.3：0〜0.6 秒で閉まり 0.9 秒から、係数 4）
      const k = Math.max(0, Math.min(1, (t - 0.1) / 0.6));
      for (const d of doors) d.open = 1 - k;
      const tm = Math.max(0, t - 1.3);
      train.position.z = -(tm * tm * 5);
    } else {
      for (const d of doors) d.open = 1; train.position.z = 0;
    }
    for (const d of doors) { d.pl.position.z = -0.34 - d.open * 0.62; d.pr.position.z = 0.34 + d.open * 0.62; d.spill.material.opacity = 0.32 * d.open; d.spill.visible = d.open > 0.02; }
    beam.material.opacity = 0.08 + 0.05 * Math.sin(vt * 5);
    beam.visible = phase === 'play';   // 滑り込み中は扉の中が見えるように消す

    // ---- 環境光：街→駅で明るく ----
    const inside = p.s > 532 ? 1 : 0;
    const onPlat = p.s >= CFG.climb.start + CFG.climb.len * 0.5;   // ホーム（屋外の夜）は霧が濃い：奥の電車は近づくまで見えない
    amb.intensity = 0.35 + inside * 0.45; hemi.intensity = 0.9 + inside * 0.4;
    scene.fog.near = onPlat ? FOG_PLAT[0] : inside ? 40 : 25; scene.fog.far = onPlat ? FOG_PLAT[1] : inside ? 170 : 150;

    // ---- カメラ ----
    let cx = p.x * 0.6, cy = heroY + 2.7, cz = -p.s + 5.4;
    let lx = p.x * 0.8, ly = heroY + 1.2, lz = -p.s - 9;
    if (phase === 'title') { cx = 0.8; cy = 2.0; cz = 4.2; lx = 0; ly = 1.5; lz = -10; }
    if (g.sub === 'climb') { cy = heroY + 2.4; cz = -p.s + 4.4; ly = heroY + 2.2; lz = -p.s - 8; }
    if (g.sub === 'fall') { cy = heroY + 3.4; cz = -p.s + 7.2; ly = heroY + 0.4; lz = -p.s - 4; }
    if (g.sub === 'gate') { cy = heroY + 2.4; cz = -p.s + 4.0; ly = heroY + 0.8; lz = -p.s - 6; }
    if (phase === 'board' || (phase === 'result' && g.result.success)) {
      cx = -0.6; cy = PY + 2.1; cz = -doorS + 1.9; lx = 4.6; ly = PY + 1.2; lz = -doorS - 0.1;   // 扉の正面寄りから車内をのぞく
    }
    if (phase === 'depart' || (phase === 'result' && !g.result.success)) {
      const ahead = CFG.trainRearS - (p.s - 6);
      if (p.s > CFG.climbEnd && ahead > 15) {
        // v2.1：電車は前方（編成の端＝最後尾が手前）。主人公の後ろから、止まっていた最後尾の位置を見る：閉まった扉の列が奥へ走り去る。
        // 中央の「発車しました」の帯に隠れないよう、最後尾が帯より上に来るように 10° 見下ろす
        cx = p.x * 0.6; cy = heroY + 2.0; cz = -p.s + 6; lx = TX - 0.8; ly = cy - ahead * Math.tan(10 * Math.PI / 180); lz = -CFG.trainRearS;
      } else if (p.s > CFG.climbEnd) { cx = p.x - 1.5; cy = heroY + 2.2; cz = -p.s + 4.2; lx = 4.5; ly = heroY + 1.6; lz = -p.s - 12; }
      else { cy = heroY + 3.2; cz = -p.s + 5.5; }
    }
    if (phase === 'title' || phase === 'board') camPos.lerp(new THREE.Vector3(cx, cy, cz), phase === 'board' ? 0.12 : 1);
    else camPos.set(cx, cy, cz);
    camLook.set(lx, ly, lz);
    camera.position.copy(camPos);
    if (shakeT > 0) { camera.position.x += Math.sin(vt * 60) * shakeT * 0.3; camera.position.y += Math.cos(vt * 53) * shakeT * 0.25; }
    camera.lookAt(camLook);
    keyLight.position.set(p.x, heroY + 3.5, -p.s - 3);

    drawHud();
    renderer.render(scene, camera);
  }
  const FOG_PLAT = [30, 140];
  const glowRed = glow(0xff2a2a, 1.3), glowGreen = glow(0x35ff7a, 1.0), glowBlue = glow(0x35a0ff, 1.0), glowWhite = glow(0xffffff, 1.4);

  // ======================= HUD =======================
  // 進行バーの目盛り
  {
    const marks = [[0, '解散'], [CFG.townEnd, '改札'], [CFG.climbEnd - 10, 'ホーム'], [CFG.doorS, '電車']];
    $('progMarks').innerHTML = marks.map(([s, t]) => `<div class="pm" style="left:${s / CFG.doorS * 100}%">${t}</div>`).join('');
  }
  function drawHud() {
    if (g.phase === 'title') return;
    const tl = g.timeLeft;
    $('time').innerHTML = `${L.dispTime(tl)}<small>秒</small>`;
    const tb = $('timeBox');
    tb.classList.toggle('warn', tl <= 20 && tl > 10);
    tb.classList.toggle('hurry', tl <= 10);
    tb.classList.toggle('blinkOff', tl <= 10 && g.phase === 'play' && Math.floor(tl * 4) % 2 === 1);
    $('redEdge').style.opacity = tl <= 10 && g.phase === 'play' ? (0.35 + 0.35 * Math.sin(vt * 10)).toFixed(2) : (g.phase === 'depart' ? '0.7' : '0');
    $('area').textContent = L.areaOf(g);
    const rm = g.phase === 'board' || (g.result && g.result.success) ? 0 : L.remainM(g);
    $('dist').innerHTML = `<small>電車まで</small>${rm}m`;
    const pr = Math.min(1, g.p.s / CFG.doorS);
    $('progFill').style.width = (pr * 100) + '%';
    $('progRunner').style.left = (pr * 100) + '%';
    // ポップアップ
    const pe = $('popup');
    if (popup && vt - popup.t0 < popup.dur) {
      const a = (vt - popup.t0) / popup.dur;
      pe.textContent = popup.text; pe.className = popup.cls;
      pe.style.opacity = a < 0.75 ? 1 : (1 - a) / 0.25;
      pe.style.transform = `scale(${a < 0.08 ? 0.6 + a * 5 : 1})`;
    } else pe.style.opacity = 0;
    // 操作ヒント（最初の数秒）
    $('hint').style.opacity = g.phase === 'play' && g.p.s < 60 && g.sub === 'run' ? 1 : 0;
    // 分岐
    const showFork = g.phase === 'play' && g.p.s > CFG.gate.s + 5 && g.p.s < CFG.climb.start;
    $('forkUI').classList.toggle('on', showFork);
    if (showFork) {
      const side = g.route || (g.p.x < 0 ? 'stairs' : 'escalator');
      $('forkL').classList.toggle('sel', side === 'stairs'); $('forkR').classList.toggle('sel', side === 'escalator');
    }
    // 改札
    const gu = $('gateUI'), gt = g.gate;
    const showGate = g.phase === 'play' && g.sub === 'gate';
    gu.classList.toggle('on', showGate);
    if (showGate) {
      $('gateZone').style.left = (CFG.gate.zoneMin * 100) + '%';
      $('gateZone').style.width = ((CFG.gate.zoneMax - CFG.gate.zoneMin) * 100) + '%';
      $('gateMarker').style.left = (gt.p * 100) + '%';
      const arming = gt.state === 'ready' && gt.t < CFG.gate.armTime;
      gu.classList.toggle('arming', arming);
      gu.classList.toggle('error', gt.state === 'error');
      gu.classList.toggle('open', gt.state === 'open');
      $('gateMsg').textContent = gt.state === 'error' ? `エラー！ 再タッチまで ${Math.max(0, CFG.gate.errorTime - gt.errT).toFixed(1)}秒`
        : gt.state === 'open' ? 'ピッ！' : arming ? '…読み取り準備中' : '緑でタップ！ ICタッチ';
    }
    // 階段
    const showStair = g.phase === 'play' && (g.sub === 'climb' || L.onStairs(g));
    $('stairUI').classList.toggle('on', showStair);
    if (showStair) {
      if (g.route === 'stairs') {
        $('stairMsg').textContent = g.sub === 'fall' ? 'ぶつかった！' : '連打！ よける側をタップ';
        $('stairFill').style.width = Math.min(100, stairRate / 8 * 100) + '%';
        $('stairMeter').style.display = '';
      } else {
        const jam = g.climb.c >= CFG.esc.jamAt && g.climb.jamLeft > 0;
        $('stairMsg').textContent = jam ? '前の人が詰まって動けない…' : 'エスカレーターで上昇中…';
        $('stairMeter').style.display = 'none';
      }
      $('stairSub').textContent = `のこり ${Math.ceil(CFG.climb.len - g.climb.c)} 段ぶん`;
    }
    // v2.4：駅の放送の字幕（放送から 5.5 秒、プレイ中だけ）
    const an = $('announce'), anOn = announceT >= 0 && g.phase === 'play' && vt - announceT < 5.5;
    an.style.opacity = anOn ? 1 : 0;
    // 発車（街・駅内）
    const dm = $('departMsg');
    const showDep = g.phase === 'depart';
    dm.style.opacity = showDep ? Math.min(1, g.endT / 0.4) : 0;
    dm.querySelector('div').textContent = g.p.s > CFG.climbEnd ? '目の前でドアが閉まった…' : '遠くで発車メロディが止んだ…';
  }

  // ======================= ループ =======================
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!manual) { update(dt); draw(); }
    requestAnimationFrame(loop);
  }
  resize(); updateBestTitle(); draw();
  requestAnimationFrame(loop);

  // ======================= 確認用の入口 =======================
  window.__game = {
    manual(on) { manual = !!on; last = performance.now(); },
    step(dt) { update(dt); draw(); },
    tick(dt) { update(dt); },            // 描画なしで進める（長い区間を速く進めるテスト用）
    draw() { draw(); },
    advance(sec, dt) { dt = dt || 1 / 60; let t = 0; while (t < sec - 1e-9) { const h = Math.min(dt, sec - t); update(h); t += h; } draw(); },
    state() {
      return {
        phase: g.phase, sub: g.sub, area: L.areaOf(g), timeLeft: g.timeLeft, timeDisp: L.dispTime(g.timeLeft),
        s: g.p.s, x: g.p.x, y: g.p.y, v: g.p.v, remainM: L.remainM(g), route: g.route,
        gate: { state: g.gate.state, p: g.gate.p, t: g.gate.t, passed: g.gate.passed, reason: g.gate.reason || '' },
        climb: g.climb, stats: g.stats, result: g.result, resultShown, best, invuln: g.p.invuln, hitKind: g.p.hitKind, fallT: g.p.fallT,
        down: g.down.map(d => ({ c: d.c, x: d.x, hit: d.hit })),
        // 電車の見え方：カメラから最後尾までの距離と霧の遠端（距離 > 霧の遠端なら完全に霧の中＝見えない）
        trainDist: camera.position.distanceTo(new THREE.Vector3(TX, PY + 1.7, -CFG.trainRearS)), fogFar: scene.fog.far,
        doorsOpen: doors.map(d => +d.open.toFixed(2)), trainZ: train.position.z,
        // v2.1：描いた電車の範囲（コース上の s、発車の移動も含む）と、描いた扉の位置。ゴールの扉が編成の端の最初の扉か確かめる
        trainSpan: (() => { const b = new THREE.Box3().setFromObject(train); return [+(-b.max.z).toFixed(2), +(-b.min.z).toFixed(2)]; })(),
        doorS: doors.map(d => d.s), targetDoorS: targetDoor ? targetDoor.s : null, ladiesDoorS: doors.filter(d => d.ladies).map(d => d.s),
        crowd: g.crowd, crowdDisp: g.crowdDisp, squeeze: g.squeeze,
        bgm: loopSnd.bgm.on, bell: loopSnd.bell.on, announceT, announceShown: $('announce').style.opacity > 0,
        hudTime: $('time').textContent, hudDist: $('dist').textContent, hudArea: $('area').textContent,
      };
    },
    start: startGame, retry: startGame, title: toTitle,
    touchDown, touchMove, touchUp, key,
    tap() { const { w, h } = stageSize(); touchDown(w / 2, h * 0.6); touchUp(w / 2, h * 0.6); },
    drainEvents() { const e = events; events = []; return e; },
    audio: {
      capture(on) { capture = !!on; },
      drain() { const q = sfxQueue; sfxQueue = []; return q; },
      render(ctx, name, args, when) { renderSfx(ctx, name, args || [], when); },
      renderLoop(ctx, name, i, when) { (name === 'bell' ? renderBellStrike : renderBgmStep)(ctx, i, when, ctx.destination); },   // v2.4
    },
  };
  if (DEBUG) { window.__game.logic = L; window.__game.raw = () => g; }
})();
