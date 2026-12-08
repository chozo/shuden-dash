// 告知動画の台本（終電ダッシュ、滑り込め）。npm run promo で撮影・書き出し。
// このプロジェクトは CommonJS なので、台本は .mjs にして PROMO_SCENARIO=scenario.mjs で読ませる。
// 操縦はテストと同じ自動操縦（tests/planner.js・autopilot.js）を iframe に読み込み、__game.step の前に1コマずつ呼ぶ。
// 見せない区間は __auto（描画なしで速く進める）で飛ばし、その間の出来事と効果音は捨てる。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = {
  planner: fs.readFileSync(path.join(here, '../../tests/planner.js'), 'utf8'),
  autopilot: fs.readFileSync(path.join(here, '../../tests/autopilot.js'), 'utf8'),
};

export const config = {
  slug: 'shuden-dash',
  url: 'https://game.chozo.net/shuden-dash/',
  orientation: 'portrait',
  game: { width: 405, height: 720 },
  serveDir: 'dist',
  gamePath: '/shuden-dash/',
  gameQuery: 'promo=1',
  music: { file: 'tools/promo/bgm.wav', volume: 0.048 },   // 効果音（-29 LUFS）より約13 dB 小さく
};

export default async function scenario(p) {
  await p.seed(5);

  // ---- 操縦の準備 ----
  await p.eval((src, w) => {
    w.eval(src.planner); w.eval(src.autopilot);
    const orig = w.__game.step;
    w.__game.step = (d) => { if (w.__pilot) w.__autoControl(w.__pilot, d); orig(d); };
  }, SRC);
  const pilot = (opts) => p.eval((o, w) => { w.__pilot = o; w.__autoReset(); }, opts);
  // 撮らずに速く進める（出来事と効果音は捨てる）
  const ff = async (opts, until, max = 120) => {
    await p.eval((a, w) => { w.__pilot = null; w.__autoReset(); w.__auto(a.o, new w.Function('s', 'g', 'return (' + a.u + ');'), a.m); }, { o: opts, u: until, m: max });
    await p.call('drainEvents'); await p.call('audio.drain');
    await pilot(opts);
  };
  const CFG = await p.eval((_, w) => { const C = w.__game.logic.CFG; return { trainRearS: C.trainRearS, seeS: C.ladies.seeS, door2: C.ladies.doors[1], toutS: w.__game.logic.OBSTACLES.find(o => o.k === 'tout').s }; });

  // ---- 出来事に合わせた効果文字 ----
  let mode = 'hook';
  p.on('hit', (e) => { if (e.kind === 'tout') { p.fx('ぐいっ！', { x: 0.3, y: 0.5, rot: -10 }); p.shake(10, 0.3); } else { p.fx('ドテッ！', { x: 0.5, y: 0.5 }); p.shake(14, 0.35); } });
  p.on('gateOk', () => { p.fx('ピッ！', { x: 0.68, y: 0.5, color: '#7dff9a', rot: 8 }); p.flash({ dur: 0.15, strength: 0.4, color: '#7dff9a' }); });
  p.on('board', () => { p.flash({ dur: 0.3 }); p.fx('セーフ！！', { x: 0.5, y: 0.42, size: 96, dur: 1.4, rot: -6 }); p.shake(10, 0.3); });
  p.on('depart', () => { if (mode === 'hook') { p.flash({ dur: 0.25, color: '#ff2e6a', strength: 0.6 }); p.fx('プシューッ！', { x: 0.5, y: 0.44, size: 80, rot: -6 }); p.shake(12, 0.4); } });

  // ======== 0〜2.6秒 つかみ：目の前で終電の扉が閉まる ========
  const RUN = { steer: 'plan', gate: 'good', stairsRate: 7, route: 'stairs' };
  await p.call('start');
  await ff(RUN, `s.s >= ${CFG.door2 - 6}`, 120);
  await p.skip(0.15);   // カメラが落ち着いてから撮り始める
  await p.eval((_, w) => { w.__game.raw().timeLeft = 0.6; });
  p.zoom(1.12, 0.01, { x: 0.5, y: 0.5 });
  await p.wait(0.5);
  p.speed(0.5, { badge: false });
  await p.wait(1.0);
  p.speed(1, { badge: false });
  p.caption('終電\n行っちゃった!?', { y: 0.58, size: 52, dur: 1.4 });
  await p.wait(1.2);
  p.zoom(1, 0.2);

  // ======== 2.6〜6秒 タイトル ========
  mode = 'main';
  await pilot(null);
  await p.call('retry');
  await p.call('drainEvents'); await p.call('audio.drain');
  p.title({ title: '終電ダッシュ\n滑り込め！', sub: '発車まで97秒！\n電車まで1000m！', dur: 3.3 });
  await p.wait(0.2);
  await pilot({ ...RUN, crashes: 1, crashKind: 'tout' });
  await p.wait(3.2);

  // ======== 6〜24秒 実際のプレイ ========
  p.caption('ドラッグで\nよけまくれ！', { y: 0.62, dur: 1.8 });
  await p.wait(2.6);
  // 街：キャッチに捕まる
  await ff({ ...RUN, crashes: 1, crashKind: 'tout' }, `s.s >= ${CFG.toutS - 16}`, 40);
  p.caption('キャッチに\n注意！', { y: 0.66, dur: 1.2, color: '#ff9ccc' });
  await p.until((s) => s.sub === 'fall' && s.hitKind === 'tout' && s.fallT > 0.9, { max: 5 });
  p.speed(3);
  await p.wait(0.8);
  p.speed(1);
  // 改札：IC タッチ
  await ff(RUN, "s.sub === 'gate' && s.gate.state === 'ready'", 60);
  p.caption('改札は\nタイミングよく！', { y: 0.27, dur: 1.6 });
  await p.until((s) => s.gate.passed || s.gate.state === 'open', { max: 4 });
  await p.wait(0.5);
  // 階段：タップ連打
  await ff(RUN, "s.sub === 'climb' && s.climb.c > 1", 60);
  p.caption('階段は\nタップ連打！', { y: 0.27, dur: 1.8 });
  p.fx('ダダダッ！', { x: 0.72, y: 0.6, rot: 10, dur: 1.2 });
  p.speed(1.5, { badge: false });
  await p.wait(2.0);
  p.speed(1);
  // ホーム：大混雑
  await ff(RUN, 's.crowd != null', 30);
  await p.wait(1.4);
  await ff(RUN, 's.s >= 826', 20);
  p.caption('ホームは\n大混雑！', { y: 0.27, dur: 1.6 });
  await p.until((s) => s.squeeze, { max: 4 });
  await p.wait(2.0);
  // 女性専用車両
  await ff(RUN, `s.s >= ${CFG.seeS + 4}`, 20);
  await p.wait(1.6);
  await ff(RUN, `s.s >= ${CFG.door2 - 3}`, 10);
  p.fx('乗れない！', { x: 0.3, y: 0.3, size: 60, rot: -10, color: '#ff9ccc', dur: 1.2 });
  await p.wait(1.4);

  // ======== 24〜27秒 クライマックス：滑り込み ========
  p.zoom(1.15, 0.3, { x: 0.6, y: 0.55 });
  p.speed(0.5);
  await p.until((s) => s.phase === 'board', { max: 4 });
  await p.wait(0.9);
  p.speed(1.6, { badge: false });
  p.zoom(1, 0.3);
  await p.until((s) => s.phase === 'result', { max: 4 });
  p.speed(1, { badge: false });
  p.caption('終電で\n帰れる〜！', { y: 0.7, size: 54, dur: 2.0, color: '#7dff9a' });
  await p.wait(2.0);

  // ======== 27〜30秒 エンドカード ========
  p.endCard({ title: '終電ダッシュ\n滑り込め！', sub: 'ブラウザで遊べる\n3Dミニゲーム', cta: '今すぐ遊べる！', dur: 3.5 });
  await p.wait(3.5);
}
