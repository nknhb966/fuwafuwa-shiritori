const $ = (id) => document.getElementById(id);
const server = window.TELIE;   // 保存や通信、管理画面とのやりとりをする窓口
const opt = (key) => (board ? board.settings : DEFAULTS)[key];   // 管理画面の設定
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const COLORS = ["#ffd84d", "#ff7f6b", "#ffffff", "#3fb8a5", "#ff9ec4"];
const BASE = 320;        // 絵の基準サイズ(実際の大きさは枚数に合わせて拡大縮小)
const stage = $("stage"), fx = $("fx"), pen = fx.getContext("2d");
let W = 1, H = 1, T = 0, zTop = 1;

function resize() {
  W = innerWidth; H = innerHeight;
  const r = Math.min(devicePixelRatio || 1, 2);
  fx.width = W * r; fx.height = H * r;
  pen.setTransform(r, 0, 0, r, 0, 0);
}
addEventListener("resize", resize);
resize();

// ---- 絵の準備: 余白を切り取り、シールのような白いふちと影を付ける ----
async function prepare(file) {
  const img = await loadImage(server.image(file)), { x: sx, y: sy, w: sw, h: sh } = inkBox(img);

  const long = clamp(Math.max(sw, sh), 500, 1000), z = long / Math.max(sw, sh), pad = long * 0.06, edge = long * 0.014;
  // SVGにcanvasの影を付けると、Safariでは中の形の1つずつに付いてしまう。先に1枚の画像にし、影とふちは、1色でぬった同じ形を少しずつずらして重ねて作る
  const sheet = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });
  const flat = sheet(sw * z, sh * z), shape = sheet(sw * z, sh * z), c = sheet(sw * z + pad * 2, sh * z + pad * 2), g = c.getContext("2d"), ink = shape.getContext("2d");
  flat.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, sw * z, sh * z);
  ink.drawImage(flat, 0, 0); ink.globalCompositeOperation = "source-in";
  const color = (v) => { ink.fillStyle = v; ink.fillRect(0, 0, shape.width, shape.height); };
  const ring = (n, r, y = 0) => { for (let i = 0; i < n; i++) g.drawImage(shape, pad + Math.cos(i * Math.PI * 2 / n) * r, pad + y + Math.sin(i * Math.PI * 2 / n) * r); };
  color("#0d3342"); g.globalAlpha = 0.02; ring(8, pad * 0.2, pad * 0.35); ring(16, pad * 0.45, pad * 0.35);
  color("#fff"); g.globalAlpha = 1; ring(20, edge);
  g.drawImage(flat, pad, pad);
  flat.width = flat.height = shape.width = shape.height = 0;   // 使い終わった分は、すぐに手放す
  return { canvas: c, w: BASE * c.width / longSide(c), h: BASE * c.height / longSide(c) };   // どの絵も、長いほうの辺を同じ長さにする
}

// 大きい絵をそのまま縮めて表示すると輪郭がギザギザになるため、表示サイズに合わせて作り直す
const longSide = (c) => Math.max(c.width, c.height);
function shrink(c, long) {
  while (longSide(c) > long * 1.02) {
    const k = Math.max(0.5, long / longSide(c)), n = document.createElement("canvas");
    n.width = Math.max(1, Math.round(c.width * k)); n.height = Math.max(1, Math.round(c.height * k));
    const g = n.getContext("2d");
    g.imageSmoothingQuality = "high"; g.drawImage(c, 0, 0, n.width, n.height);
    c = n;
  }
  return c;
}
function setArt(s, canvas) { s.node.replaceChildren(canvas, s.name, s.back); s.art = canvas; }
function fit(s, u) {
  const need = Math.max(s.w, s.h) * u * Math.min(devicePixelRatio || 1, 2) * 1.2, now = longSide(s.art);
  if (now > need * 1.3) setArt(s, shrink(s.art, need));
  else if (now < need * 0.7 && now < s.full * 0.95) enlarge(s);
}
const enlarge = (s) => prepare(s.file).then((art) => setArt(s, art.canvas), () => {});

// ---- 漂う絵 ----
const sprites = new Map();
const busy = new Set();
let pool = new Map(), real = new Map(), samples = new Map(), extra = new Map(), realWords = [], known = null, hasWorks = false, queue = [], hero = null, heroLoading = false, swapAt = 12;
// pool: いま画面に出してよい絵 / real: 作品とくわえた絵 / samples: 見本の絵のすべて / extra: そのうち使うもの
const demo = () => opt("show") > 0 || !hasWorks;   // 通常の画面に見本を出す。作品がまだないときも出す
const isSample = (k) => k.startsWith("sample:"), isBug = (k) => k.startsWith("bug:"), isTrap = (k) => Boolean(samples.get(k) && samples.get(k).trap);
const endsN = (word) => Boolean(word) && lastChar(word) === "ん";
const usable = (k) => pool.has(k) && Boolean(words.get(k)) && !endsN(words.get(k)) && !used.has(k) && !(game && game.said.has(words.get(k)));   // しりとりを続けられる絵
function rebuild() {
  if (!game || game.opening) { const off = new Set(opt("off")); extra = new Map([...samples].filter(([, w]) => !off.has(w.word))); }   // ゲームの途中では、使う見本を変えない
  const works = game ? game.set.real : opt("show") < 2;
  pool = new Map([...(works ? real : []), ...(game || demo() ? [...extra].filter(([, w]) => game || !w.trap).map(([k, w]) => [k, w.file]) : [])]);
  words = new Map([...[...samples].map(([k, w]) => [k, w.word]), ...realWords]);
  for (const s of sprites.values()) label(s);
}
// 出してはいけなくなった絵を帰らせて、空いた分を出す。枚数が多すぎるときは減らす
function settle() {
  rebuild();
  for (const s of sprites.values()) if (!s.bug && s !== asking && !pool.has(s.key)) s.leaving = true;
  queue = queue.filter((k) => real.has(k));
  if (game) return;
  for (let i = 0; i < 60; i++) makeRoom();
  refill();
}
// 次に出す絵を選ぶ。まぜるときは、作品と見本が半分ずつになるようにする
function pickSpare(random, closing) {
  const spare = [...pool.keys()].filter((k) => !sprites.has(k) && !busy.has(k) && !queue.includes(k) && !used.has(k) && !isTrap(k));
  const mine = spare.filter((k) => !isSample(k)), others = spare.filter(isSample);
  const useOthers = others.length && (!mine.length || shownReal() >= Math.ceil(limit() / 2));
  const list = useOthers ? wanted(others, closing) : mine;
  return list[random ? Math.floor(rand(0, list.length)) : 0];
}
// 画面の絵どうしがつながるように、続きがまだない絵の「次の絵」を優先し、なければ画面にない文字の絵を選ぶ
function wanted(list, closing) {
  const shown = cards().filter((k) => words.get(k) && !endsN(words.get(k))), head = (k) => plain(words.get(k)[0]), tail = (k) => plain(lastChar(words.get(k)));
  const heads = new Set(shown.map(head)), open = new Set(shown.filter((k) => !shown.some((o) => o !== k && head(o) === tail(k))).map(tail));
  let good = list.filter((k) => open.has(head(k)));
  if (closing) { const ends = good.filter((k) => heads.has(tail(k))); if (ends.length) good = ends; }
  if (!good.length) good = list.filter((k) => !heads.has(head(k)));
  return good.length ? good : list;
}
const showing = () => [...sprites.values()].filter((s) => !s.leaving).map((s) => s.key).concat([...busy]).filter((k) => !isBug(k));
const cards = () => showing().filter((k) => !isTrap(k));   // 「ん」の見本とおじゃま虫を除いた絵
const shownReal = () => [...sprites.values()].filter((s) => !s.leaving && !s.bug && !isSample(s.key)).length + [...busy].filter((k) => !isSample(k) && !isBug(k)).length;
const SIZE = 0.115;   // 絵の大きさ(画面に対する割合)。枚数が変わっても、この大きさのまま
const side = () => clamp(Math.sqrt(W * H) * SIZE, 84, Math.min(W, H) * 0.3) * opt("size") / 100;
const unit = () => side() / BASE;
const capacity = () => opt("amount") || clamp(Math.floor(W * (floor() - ceiling()) / (side() ** 2 * 2.3)), 6, 60);   // 同時に漂う枚数
const limit = () => game ? Math.max(5, capacity() - trapGoal() - game.set.bugs) : capacity();                       // そのうち、しりとりに使う絵の枚数

function freeSpot() {
  let best = null;
  for (let i = 0; i < 14; i++) {
    const p = { x: rand(0.12, 0.88) * W, y: rand(0.14, 0.86) * (floor() - ceiling()) + ceiling(), d: Infinity };
    for (const s of sprites.values()) if (!s.leaving) { const q = s.to || s; p.d = Math.min(p.d, Math.hypot(q.x - p.x, q.y - p.y)); }
    if (!best || p.d > best.d) best = p;
  }
  return best;
}

// ゲーム中に加わる絵は、目立たないように画面の左右の端から流れて入ってくる
function edgeSpot(half) {
  let best = null;
  for (let i = 0; i < 14; i++) {
    const side = Math.random() < 0.5 ? -1 : 1, p = { side, x: side < 0 ? -half : W + half, y: rand(0.16, 0.84) * (floor() - ceiling()) + ceiling(), d: Infinity };
    for (const s of sprites.values()) p.d = Math.min(p.d, Math.hypot(s.x - p.x, s.y - p.y));
    if (!best || p.d > best.d) best = p;
  }
  return best;
}

async function add(key, wait) {
  if (sprites.has(key)) return sprites.get(key);
  if (busy.has(key) || !(pool.has(key) || isBug(key)) || used.has(key)) return null;
  const quiet = Boolean(game && !game.opening);
  busy.add(key);
  try {
    const file = isBug(key) ? "bug.svg" : pool.get(key), art = await prepare(file);
    if (!(pool.has(key) || isBug(key) && game)) return null;   // 準備している間にゲームが終わった
    const node = document.createElement("div"), at = quiet ? edgeSpot(art.w * unit() * 0.6) : freeSpot();
    node.className = "sprite";
    node.style.width = art.w + "px"; node.style.height = art.h + "px";
    const s = { key, file, bug: isBug(key), trap: isTrap(key), gone: 0, node, w: art.w, h: art.h, x: at.x, y: at.y, vx: 0, vy: 0, ang: rand(0, 6.28), ph: rand(0, 6.28), sp: rand(0.7, 1.3),
      enter: at.side || 0, to: at.side ? freeSpot() : null, sc: 0, scv: 0, sq: 0, sqv: 0, rot: rand(-0.2, 0.2), rotv: 0, held: null, start: T + (wait || 0), fresh: 0, leaving: false, hero: false,
      name: Object.assign(document.createElement("div"), { className: "name" }), back: Object.assign(document.createElement("div"), { className: "back" }), turn: 0, backUntil: 0, stay: 0, fly: null, shake: 0, full: longSide(art.canvas), fitAt: T + (wait || 0) + rand(1.5, 2.5) };
    setArt(s, art.canvas);
    label(s);
    node.style.transform = "scale(0)";
    node.style.zIndex = ++zTop;
    stage.append(node);
    sprites.set(key, s);
    return s;
  } catch { return null; } finally { busy.delete(key); }
}

function makeRoom() {
  const staying = [...sprites.values()].filter((s) => !s.leaving && !s.bug && !s.trap);
  if (staying.length <= limit() + (game && !game.next ? 4 : 0)) return;
  const free = staying.filter((s) => !s.hero && s !== asking && s.held === null && s.fresh < T).sort((a, b) => a.start - b.start);
  const keep = game ? lookAhead().keep : null;   // この先つながる絵は残す
  const out = game ? free.find((s) => words.get(s.key) && !keep.has(s.key)) || free.find((s) => !words.get(s.key)) : free[0];
  if (out) out.leaving = true;
}

function step(s, dt, u) {
  if (T < s.start) return;
  const big = Math.min(W, H) * 0.6 / BASE;
  const goal = s.leaving && T > s.stay ? 0 : s.hero ? big : u * (s.held !== null ? 0.84 : 1);
  if (s.enter && !s.sc) { s.sc = goal; s.vx = -s.enter * Math.max(70, s.w * goal * 0.7); }
  s.scv += ((goal - s.sc) * 90 - s.scv * (s.leaving ? 19 : 9)) * dt;
  s.sc = Math.max(0, s.sc + s.scv * dt);
  s.sqv += (-s.sq * 170 - s.sqv * 6) * dt;
  s.sq = clamp(s.sq + s.sqv * dt, -0.35, 0.35);
  const sway = s.hero ? Math.sin(T * 3) * 0.05 : Math.sin(T * 0.7 * s.sp + s.ph) * 0.1;
  if (s.gone && T > s.gone) s.leaving = true;
  if (s.shake > T) s.rotv += Math.sin(T * 38) * 130 * dt;
  if (game && game.tip === s && T % 2.6 < 1.7) s.rotv += Math.sin(T * 7.4) * 7 * dt;   // ヒント
  s.rotv += ((sway - s.rot) * 55 - s.rotv * 4) * dt;
  s.rot += s.rotv * dt;

  if (s.hero) {
    s.vx += ((W / 2 - s.x) * 60 - s.vx * 14) * dt;
    s.vy += ((H * 0.45 - s.y) * 60 - s.vy * 14) * dt;
  } else if (s.fly && T > s.stay) {
    s.vx += ((s.fly.x - s.x) * 70 - s.vx * 15) * dt; s.vy += ((s.fly.y - s.y) * 70 - s.vy * 15) * dt;
  } else if (s.held !== null || s.fly) {
    s.vx *= Math.exp(-12 * dt); s.vy *= Math.exp(-12 * dt);
  } else if (s.enter) {
    const half = s.w * s.sc / 2, haste = asking ? 3 : 1;   // 名前の入力中は見えにくいので、その間に入りきる
    s.vx += (-s.enter * Math.max(70, half * 1.4) * haste - s.vx) * 4 * haste * dt; s.vy *= Math.exp(-2 * dt);
    if (s.enter < 0 ? s.x > half : s.x < W - half) { s.ang = (s.enter < 0 ? 0 : Math.PI) + rand(-0.6, 0.6); s.enter = 0; }
  } else {
    s.ang += (Math.sin(T * 0.23 * s.sp + s.ph) + Math.sin(T * 0.11 + s.ph * 2)) * 0.5 * dt;
    const hw = s.w * s.sc / 2, hh = s.h * s.sc / 2, top = ceiling(), low = floor();
    let pace = Math.min(W, H) * (s.bug ? 0.1 : 0.034) * s.sp * opt("speed") / 100;
    if (s.to) {   // 端から入った絵は、空いている場所まで流れていく
      s.ang = Math.atan2(s.to.y - s.y, s.to.x - s.x); pace = Math.max(pace, Math.min(W, H) * 0.09);
      if (Math.hypot(s.to.x - s.x, s.to.y - s.y) < 40 || T > s.start + 15) s.to = null;
    }
    if ((s.x < hw && Math.cos(s.ang) < 0) || (s.x > W - hw && Math.cos(s.ang) > 0)) s.ang = Math.PI - s.ang;
    if ((s.y < top + hh && Math.sin(s.ang) < 0) || (s.y > low - hh && Math.sin(s.ang) > 0)) s.ang = -s.ang;
    let gx = Math.cos(s.ang) * pace, gy = Math.sin(s.ang) * pace * 0.75;
    for (const o of sprites.values()) {
      if (o === s || o.hero || o.leaving || s.bug || o.bug) continue;
      const dx = s.x - o.x, dy = s.y - o.y, d = Math.hypot(dx, dy) || 1, near = u * BASE * (game ? 1.14 : 1.02), push = game ? 2.6 : 1.8;   // 名前が出ているときは広めに離す
      if (d < near) { gx += dx / d * (near - d) * push; gy += dy / d * (near - d) * push; }
    }
    s.vx += (gx - s.vx) * 1.3 * dt; s.vy += (gy - s.vy) * 1.3 * dt;
    if (s.x < hw * 0.8) s.vx = Math.max(s.vx, 0) + (hw * 0.8 - s.x) * 3 * dt + (s.vx < 0 ? -s.vx * 0.6 : 0);
    if (s.x > W - hw * 0.8) s.vx = Math.min(s.vx, 0) - (s.x - W + hw * 0.8) * 3 * dt - (s.vx > 0 ? s.vx * 0.6 : 0);
    if (s.y < top + hh * 0.8) s.vy = Math.max(s.vy, 0) + (top + hh * 0.8 - s.y) * 3 * dt + (s.vy < 0 ? -s.vy * 0.6 : 0);
    if (s.y > low - hh * 0.8) s.vy = Math.min(s.vy, 0) - (s.y - low + hh * 0.8) * 3 * dt - (s.vy > 0 ? s.vy * 0.6 : 0);
  }
  s.x += s.vx * dt; s.y += s.vy * dt;
  if (!s.hero && !s.enter) { s.x = clamp(s.x, 0, W); s.y = clamp(s.y, 0, H); }
  const bob = s.hero || s.held !== null ? 0 : Math.sin(T * 1.1 * s.sp + s.ph) * Math.min(W, H) * 0.012;
  const side = T < s.backUntil ? 1 : 0;   // 1: 裏を見せる
  s.turn = calm ? side : clamp(s.turn + (side ? dt : -dt) / 0.32, 0, 1);
  s.node.classList.toggle("turned", s.turn > 0.5);
  s.node.style.transform = "translate3d(" + (s.x - s.w / 2).toFixed(2) + "px," + (s.y + bob - s.h / 2).toFixed(2) + "px,0) rotate(" + s.rot.toFixed(4) + "rad) scale(" + (s.sc * (1 + s.sq) * Math.abs(Math.cos(Math.PI * s.turn))).toFixed(4) + "," + (s.sc * (1 - s.sq)).toFixed(4) + ")";
  s.node.classList.toggle("fresh", !s.hero && s.fresh > T);
  if (s.leaving && s.sc < 0.02 && (!s.fly || T > s.fly.end)) { s.node.remove(); sprites.delete(s.key); }
}

// ---- 新しい絵の登場 ----
async function nextHero() {
  // 一度にたくさん届いたときは、新しい6枚(しりとり中は1枚)だけを大きく見せて、残りはそのまま漂わせる
  while (queue.length > (game ? 1 : 6)) { const k = queue.shift(); add(k).then((s) => { if (s) s.fresh = T + 60; makeRoom(); }); }
  heroLoading = true;
  const s = await add(queue.shift());
  heroLoading = false;
  if (!s) return;
  if (s.sc < 0.05) { s.x = W / 2; s.y = H * 0.45; s.start = T; }
  s.hero = true; s.leaving = false; s.fresh = 0; s.enter = 0; s.to = null;
  if (longSide(s.art) < s.full * 0.95) enlarge(s);
  s.node.style.zIndex = 100002;
  hero = { s, end: T + (queue.length > 1 || game ? 2.8 : 4.4), boom: T + 0.12, more: T + 1.3 };
  document.body.classList.add("spot");
}
function endHero() {
  const s = hero.s, a = rand(0, 6.28), v = Math.min(W, H) * 0.9;
  s.hero = false; s.fresh = T + 60; s.fitAt = T + 1.5; s.node.style.zIndex = ++zTop;
  s.vx = Math.cos(a) * v; s.vy = Math.sin(a) * v * 0.7; s.ang = a;
  hero = null;
  if (!queue.length) document.body.classList.remove("spot");
  makeRoom();
}

// ---- タッチ ----
function pick(e) {
  const hit = e.target.closest && e.target.closest(".sprite");
  let best = null, gap = 40;   // 小さい子の指でも当たるよう、40pxまでのずれを許す
  for (const s of sprites.values()) {
    if (s.leaving) continue;
    if (s.node === hit) return s;
    const d = Math.hypot(Math.max(0, Math.abs(e.clientX - s.x) - s.w * s.sc / 2), Math.max(0, Math.abs(e.clientY - s.y) - s.h * s.sc / 2));
    if (d < gap) { gap = d; best = s; }
  }
  return best;
}
stage.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  const s = pick(e), x = e.clientX, y = e.clientY;
  ring(x, y, s ? 1 : 0.6, 0);
  if (s && !game) Sound.play("touch", Math.floor(rand(0, 5))); else Sound.play("tap");
  if (!s) return burst(x, y, 5, 0.5);
  ring(x, y, 1.5, 0.09);
  if (!game) burst(x, y, 16, 1);   // ゲーム中の星は、つながったときのごほうびにする
  s.held = e.pointerId; s.heldAt = T; s.px = x; s.py = y;
  s.sqv += 5;
  if (!s.hero) s.node.style.zIndex = ++zTop;
});
function release(e) {
  for (const s of [...sprites.values()]) if (s.held === e.pointerId) {
    if (game && !hero && e.type === "pointerup") { s.held = null; s.scv += s.sc * 7; s.sqv -= 7; touchCard(s); } else letGo(s);
  }
}
function letGo(s) {
  s.held = null;
  let dx = s.x - s.px, dy = s.y - s.py, d = Math.hypot(dx, dy);
  if (d < 12) { const a = rand(0, 6.28); dx = Math.cos(a); dy = Math.sin(a); d = 1; }
  const v = Math.min(W, H) * 0.55;
  s.vx += dx / d * v; s.vy += dy / d * v; s.ang = Math.atan2(dy, dx);
  s.scv += s.sc * 7; s.sqv -= 7; s.rotv += (dx < 0 ? -1 : 1) * 7;
}
addEventListener("pointerup", release);
addEventListener("pointercancel", release);
// 指でさわると、離した直後に同じ場所へクリックも届く。開いたばかりの名前入力画面のボタンが押されないようにする
stage.addEventListener("touchend", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
$("ask").addEventListener("click", (e) => { if (e.isTrusted && performance.now() - askOpened < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
addEventListener("contextmenu", (e) => { if (!e.target.matches || !e.target.matches("input")) e.preventDefault(); });

// ---- 光や紙ふぶき ----
let bits = [];
function ring(x, y, power, delay) { bits.push({ ring: true, x, y, t: -delay, max: 0.6, r: 90 * power }); }
function burst(x, y, n, power) {
  for (let i = 0; i < (calm ? Math.ceil(n / 3) : n); i++) {
    const a = rand(0, 6.28), v = rand(120, 380) * power;
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80 * power, t: 0, max: rand(0.5, 0.95), size: rand(8, 17) * (0.6 + power * 0.4), color: COLORS[i % COLORS.length], rot: a, vr: rand(-7, 7), star: true, g: 260 });
  }
}
function confetti() {
  const n = calm ? 24 : 110, m = Math.min(W, H);
  for (let i = 0; i < n; i++) {
    const a = rand(0, 6.28), v = rand(0.5, 1.7) * m;
    bits.push({ x: W / 2, y: H * 0.45, vx: Math.cos(a) * v, vy: Math.sin(a) * v - m * 0.25, t: 0, max: rand(1.4, 2.6), size: rand(9, 20), color: COLORS[i % COLORS.length], rot: a, vr: rand(-9, 9), star: i % 3 === 0, g: m * 0.75, drag: 1.7 });
  }
}
function drawBits(dt) {
  pen.clearRect(0, 0, W, H);
  drawSwarm(dt);
  if (!bits.length) return;
  bits = bits.filter((b) => (b.t += dt) < b.max);
  for (const b of bits) {
    if (b.t < 0) continue;
    const p = b.t / b.max;
    pen.globalAlpha = 1 - p * p;
    if (b.ring) {
      const r = b.r * (1 - (1 - p) ** 3);
      pen.lineWidth = 12 * (1 - p) + 4; pen.strokeStyle = "#17414c59"; pen.beginPath(); pen.arc(b.x, b.y, r, 0, 6.3); pen.stroke();
      pen.lineWidth = 10 * (1 - p) + 1; pen.strokeStyle = b.bad ? "#e5402a" : "#fff"; pen.beginPath(); pen.arc(b.x, b.y, r, 0, 6.3); pen.stroke();
      continue;
    }
    const f = Math.exp(-(b.drag || 1.2) * dt);
    b.vx *= f; b.vy = b.vy * f + b.g * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt;
    pen.save(); pen.translate(b.x, b.y); pen.rotate(b.rot); pen.fillStyle = b.color;
    if (b.star) {
      pen.beginPath();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? b.size * 0.45 : b.size, a = i * Math.PI / 5; pen.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      pen.closePath(); pen.strokeStyle = "#17414c55"; pen.lineWidth = 1.5; pen.fill(); pen.stroke();
    } else pen.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2 * Math.abs(Math.cos(b.rot * 1.7)) + 2);
    pen.restore();
  }
  pen.globalAlpha = 1;
}

// ---- 絵しりとり ----
// 名前が決まっている絵: 前のことばの最後の文字から始まればつながる
// 名前がない絵(？): さわった人が、その文字から始まる名前をその場で付ける(その回だけ有効)
let words = new Map(), used = new Set(), game = null, typed = "", fixed = "", asking = null, askOpened = 0, sayTimer;
const ceiling = () => game ? 112 : 0;
const floor = () => game ? H - 30 : H;   // 名前の分をあける
const LITTLE = Object.fromEntries(Object.entries(LARGE).slice(0, 10).map(([a, b]) => [b, a]));

function label(s) {
  const word = words.get(s.key);
  s.name.hidden = s.bug;
  s.name.textContent = word || "？";
  s.name.classList.toggle("free", !word);
}
function say(text) {
  $("say").textContent = text; $("say").classList.add("on");
  clearTimeout(sayTimer); sayTimer = setTimeout(() => $("say").classList.remove("on"), 2600);
}
function playable(key) {
  if (used.has(key) || isBug(key)) return false;
  const word = words.get(key);
  return !word || !endsN(word) && (!game.said.has(word) && (!game.next || same(word[0], game.next)));
}
// ---- 先読み ----
// いまつながる絵それぞれについて、2手先までの続きが画面にあるかをたどる。
// keep: この先つながるので残す絵 / need: 続きがまだ画面にない文字(path が短いほど急ぐ)
const AHEAD = 2;
function lookAhead() {
  const shown = showing().filter(usable), keep = new Set(), need = [];
  const walk = (letter, path, depth) => {
    if (letter === "ん") return;
    const found = shown.filter((k) => !path.includes(k) && same(words.get(k)[0], letter));
    if (!found.length) need.push({ letter, path });
    for (const k of found) {
      keep.add(k);
      if (path.length < depth) walk(lastChar(words.get(k)), [...path, k], depth);
    }
  };
  if (game.next) walk(game.next, [], AHEAD);
  else for (const k of shown) walk(lastChar(words.get(k)), [k], 1);   // 最初の1枚は、どれを選んでも続くようにする
  if (asking && typed.length > 1) walk(lastChar(typed), [], 0);        // 名前を入力している間に、その続きも用意する
  need.sort((a, b) => a.path.length - b.path.length);
  return { keep, need };
}
// その文字から始まる絵。まだ使っていない絵を優先し、使い切っていたら、いちばん前に使った絵をもう一度使う
function follow(letter, path) {
  const named = [...pool.keys()].filter((k) => words.get(k) && !endsN(words.get(k)) && !path.includes(k) && same(words.get(k)[0], letter));
  const fresh = named.filter((k) => !used.has(k) && !game.said.has(words.get(k)));
  if (fresh.length) return fresh;
  return named.filter((k) => turn(k) < game.chain.length - 1).sort((a, b) => turn(a) - turn(b)).slice(0, 1);
}
const turn = (k) => game.chain.findLastIndex((c) => c.key === k || c.word === words.get(k));   // 最後に使ったのは何番目か
// みんなの作品を出し切ったら、6手より前に使った作品がまた出られるようにする(「？」の絵は、毎回ちがう名前を付けられる)
function reuseReal() {
  if (!game.set.real || [...real.keys()].some((k) => !used.has(k) && !sprites.has(k) && !busy.has(k))) return;
  const old = [...real.keys()].filter((k) => used.has(k) && !sprites.has(k) && turn(k) < game.chain.length - 6).sort((a, b) => turn(a) - turn(b))[0];
  if (old) { used.delete(old); game.said.delete(words.get(old)); }
}
function bring(letter, path) {
  let list = follow(letter, path).filter((k) => !busy.has(k) && !queue.includes(k) && !(sprites.has(k) && (!sprites.get(k).leaving || sprites.get(k).fly)));
  if (!game.next) list = wanted(list, true);
  const key = list[Math.floor(rand(0, list.length))];
  if (!key) return;
  used.delete(key); game.said.delete(words.get(key));
  if (sprites.has(key)) sprites.get(key).leaving = false; else add(key).then(makeRoom);
}
function prepareAhead() {
  if (!game || game.over) return;
  reuseReal();
  const { keep, need } = lookAhead();
  let early = 0;
  for (const { letter, path } of need) {
    if (path.length > (game.next ? 1 : 0)) {   // 先の分は、1枚ずつ間をあけて出す
      if (early++ || (game.next ? keep.size >= limit() * 0.6 : cards().length >= limit() + 4)) break;
    }
    if (!showing().some((k) => usable(k) && !path.includes(k) && same(words.get(k)[0], letter))) bring(letter, path);
  }
}
function thumb(art) {
  const small = shrink(art, 240), c = document.createElement("canvas");
  c.width = small.width; c.height = small.height;
  c.getContext("2d").drawImage(small, 0, 0);
  return c;
}
function link(item) {
  const box = document.createElement("div"), text = document.createElement("span"), outer = document.createElement("div");
  const chars = [...item.word], end = item.word.replace(/ー+$/, "").length - 1;
  chars.forEach((c, i) => text.append(i === 0 || i === end ? Object.assign(document.createElement("b"), { textContent: c }) : c));
  box.append(thumb(item.art), text);
  outer.className = item.mine ? "link mine" : "link"; outer.append(box);
  return outer;
}

// ---- 管理画面との連絡 ----
// phase: idle 通常の画面 / ready ランキング / count 3・2・1 / play しりとり中 / result 結果
let phase = "idle", board = null, live = null, told = "", lastRank = 0, resultEnd = 0;
const post = server.post;
const covered = () => ["panel", "scan"].some((id) => $(id) && !$(id).hidden);   // 同じページの中で、管理画面やQRコードの読み取りが開いている
function tell() {   // いまの様子を管理画面に伝える(変わったときだけ)
  if (live === null) return;
  const body = { id: live, phase, left: game ? Math.ceil(game.left) : 0, count: game ? game.chain.length : 0, miss: game ? game.miss : 0, next: game ? game.next : "", rank: phase === "result" ? lastRank : 0, quiet: Sound.locked(), amount: capacity() };
  const text = JSON.stringify(body);
  if (text === told) return;
  told = text;
  post("/status", body).catch(() => {});
}
function command(action, settings) {
  const playing = phase === "count" || phase === "play";
  if (action === "reload") location.reload();
  if (action === "ready" && phase !== "idle") rest("ready");
  if (action === "start" && !playing && phase !== "idle") startGame(settings);
  if (action === "stop" && playing) { if (phase === "play") finish("おしまい！"); else rest("ready"); }
}
// 管理画面で選んだほう(通常・絵しりとり)に合わせる
function followMode() {
  if (live === null || !board) return;
  if (board.settings.shiritori && phase === "idle") rest("ready");
  if (!board.settings.shiritori && phase !== "idle") rest("idle");
}
const clock = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
const minutes = (s) => (s >= 60 ? Math.floor(s / 60) + "分" : "") + (s % 60 ? s % 60 + "秒" : "");
const box = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
function showRanking() {
  if (!board) return;
  $("class").textContent = minutes(board.settings.seconds) + "の部";
  $("rank").replaceChildren(...board.ranking.map((r, i) => {
    const row = box("li", (i < 3 ? "top" : "") + (r.id === board.latest ? " new" : ""), "");
    row.append(box("b", "", i + 1 + "位"), box("span", "", r.name || "なまえなし"), box("strong", "", r.count + "まい"), box("small", "", "おてつき " + r.miss));
    return row;
  }));
  $("empty").hidden = board.ranking.length > 0; $("rank").hidden = !board.ranking.length;
  drawHow();
  $("ready").hidden = false;
}

// 遊び方を、見本の絵で見せる
let howDrawn = null;
async function drawHow() {
  if (!samples.size || !board) return;
  const bugs = board.settings.bugs > 0, text = String(bugs);
  if (howDrawn === text) return;
  howDrawn = text;
  try {
    const pic = async (word) => ({ word, art: thumb((await prepare(samples.get("sample:" + word).file)).canvas) });
    const [chain, bad, bug] = await Promise.all([Promise.all(["あめ", "めだる", "るびー"].map(pic)), pic("みかん"), prepare("bug.svg")]);
    if (howDrawn !== text) return;
    $("howChain").replaceChildren(...chain.map(link));
    const line = (art, words) => { const li = box("li", "", ""); li.append(thumb(art), words); return li; };
    $("howBad").replaceChildren(line(bad.art, "「ん」でおわると 時間がへる"), ...(bugs ? [line(bug.canvas, "さわると じゃまされる")] : []));
    $("how").hidden = false;
  } catch { howDrawn = null; }
}

// ---- 画面のボタン ----
// 絵しりとりの間は、遊ぶ人が使うものだけを出す。スマホとタブレットでは、参加者が通常の画面と行き来できる
const touchFirst = matchMedia("(pointer: coarse)"), handheld = () => touchFirst.matches;   // 指でさわるのが基本の端末(スマホ・タブレット)
let barPhase = "";
function drawBar() {
  document.body.classList.toggle("self", Boolean(board && !board.admins));   // 管理画面を開いていない
  document.body.classList.toggle("visitor", phase !== "idle"); document.body.classList.toggle("handheld", handheld());
  const at = phase === "result" && $("result").hidden || live === null ? "" : phase === "idle" && !handheld() ? "" : phase + handheld();
  if (barPhase !== at) {
    barPhase = at;
    const text = at && { idle: "しりとりであそぶ", ready: "スタート", result: "ランキングへ" }[phase], b = $("barMain"), back = $("barBack");
    $("bar").hidden = !text; b.textContent = text || "";
    back.hidden = phase !== "ready" || !handheld();
    b.disabled = back.disabled = true; setTimeout(() => { b.disabled = back.disabled = false; }, 500);   // 切り替わった直後の二度押しを防ぐ
  }
  if (board && document.activeElement !== $("player")) $("player").value = board.settings.player;
}
$("barMain").onclick = () => {
  $("player").blur();
  if (phase === "result") rest("ready");
  else if (phase === "idle") post("/settings", { shiritori: true }).catch(() => {});
  else post("/command", { action: "start" }).catch(() => {});
};
$("barBack").onclick = () => post("/settings", { shiritori: false }).catch(() => {});
touchFirst.addEventListener("change", () => drawBar());
$("player").oninput = () => post("/settings", { player: $("player").value }).catch(() => {});
$("player").onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) $("player").blur(); };

// ---- ゲームの始まりと終わり ----
function startGame(settings) {
  rest("count");
  lastRank = 0;
  game = { chain: [], said: new Set(), done: new Set(), next: "", over: false, opening: true, check: T + 1.5, set: settings, left: settings.seconds, miss: 0, count: 3.99, trapAt: T + 8, bugAt: 0, recent: [], wait: 0, tip: null, told: false };
  $("chain").replaceChildren(); $("next").replaceChildren();
  document.body.classList.add("game"); document.body.classList.toggle("nameless", settings.names === false);
  rebuild();
  if (![...pool.keys()].some((k) => !isTrap(k))) { rest("ready"); $("note").textContent = "いまは 出せる絵が ないよ。かかりの人に しらせてね"; return; }
  // みんなの作品と見本を半分ずつにする(作品が少なければ、その分は見本)。多いほうは減らして場所をあける
  const goal = Math.min(settings.real ? real.size : 0, Math.ceil(limit() / 2)), staying = [...sprites.values()].filter((s) => !s.leaving && !s.hero).sort((a, b) => a.start - b.start);
  const mine = staying.filter((s) => !isSample(s.key)), others = staying.filter((s) => isSample(s.key));
  mine.forEach((s, i) => { if (!pool.has(s.key) || i < mine.length - goal) s.leaving = true; });
  others.forEach((s, i) => { if (!pool.has(s.key) || i < others.length - (limit() - goal)) s.leaving = true; });
  refill();
  for (let i = 0; i < trapGoal() + settings.bugs; i++) spice();
  game.opening = false;
  $("count").hidden = false; showCount();
  drawBar(); tell();
}
function showCount() {
  const n = Math.floor(game.count), text = n > 0 ? String(n) : "スタート！";
  if ($("count").textContent !== text) Sound.play(n > 0 ? "count" : "go");
  if ($("count").textContent !== text) $("count").replaceChildren(box("b", n > 0 ? "" : "go", text));
}
// ゲームを片づけて、通常の画面(idle)か、ランキング(ready)にする
function rest(next) {
  const was = game;
  game = null; asking = null; phase = next; used = new Set(); resultEnd = 0;
  clearPranks();
  for (const id of ["ask", "result", "ready", "count", "rights"]) $(id).hidden = true;
  $("say").classList.remove("on"); $("note").textContent = "";
  document.body.classList.remove("game", "hurry", "nameless");
  if (was) {
    for (const s of sprites.values()) { s.backUntil = 0; if (s.bug) s.leaving = true; }
    settle();
  }
  if (next === "ready") showRanking();
  drawBar(); tell();
}
function refill() {
  const room = limit() - cards().length;
  for (let i = 0; i < room; i++) {
    const key = pickSpare(Boolean(game) || demo(), room - i < 4);
    if (!key) break;
    add(key, i * (room > 30 ? 0.06 : 0.1));
  }
}
function finish(title) {
  const round = game;
  if (!round || round.over) return;
  round.over = true; phase = "result"; asking = null; $("ask").hidden = true; $("count").hidden = true;
  clearPranks();
  Sound.play("end");
  const count = round.chain.length;
  // 記録は管理プログラムが保存する。返事がないときも、結果の表示は止めない
  const saved = !count ? null : Promise.race([post("/record", { id: live, count, miss: round.miss, seconds: round.set.seconds }).then((r) => r.ok ? r.json() : null).catch(() => null), new Promise((ok) => setTimeout(ok, 4000, null))]);
  tell();
  say(title);
  setTimeout(async () => {
    const record = await saved;
    if (game !== round) return;
    lastRank = record ? record.rank : 0;
    $("ending").textContent = title;
    $("score").textContent = count + "まい つながった！";
    $("place").textContent = lastRank === 1 ? "だい1位！ 新記録！" : lastRank && lastRank <= 10 ? "ランキング " + lastRank + "位！" : "";
    const mine = round.chain.filter((item) => item.mine).length;
    $("mine").textContent = [mine ? "★ みんなの作品 " + mine + "まい" : "", "おてつき " + round.miss + "回", count && !record ? "記録を保存できませんでした" : ""].filter(Boolean).join("　");
    $("total").replaceChildren(...round.chain.map(link));
    $("result").hidden = false; $("result").scrollTop = 0; resultEnd = T + round.set.result;   // しばらくすると、ランキングに戻る
    Sound.play(!count ? "zero" : lastRank === 1 ? "best" : "result");
    if (count) confetti();
    drawBar(); tell();
  }, 1300);
}

// ---- 名前を出さない設定のとき、さわった絵を裏返して、裏に書いた名前を見せる ----
const nameless = () => Boolean(game && game.set.names === false);
function turnOver(s, word, seconds) {
  if (!nameless()) return;
  const chars = [...word], last = word.replace(/ー+$/, "").length - 1, count = chars.length < 5 ? 1 : chars.length < 11 ? 2 : Math.ceil(chars.length / 6), rows = [];
  for (let from = 0, left = count; left > 0; left--) {   // 長い名前は、小さい文字や「ー」が行の頭に来ないように分ける
    let to = left > 1 ? from + Math.ceil((chars.length - from) / left) : chars.length;
    while (left > 1 && to > from + 1 && /[ぁぃぅぇぉっゃゅょゎー]/.test(chars[to])) to--;
    const row = document.createElement("div");
    for (let i = from; i < to; i++) row.append(i === 0 || i === last ? box("b", "", chars[i]) : chars[i]);
    rows.push(row); from = to;
  }
  s.back.replaceChildren(...rows);
  s.back.style.fontSize = Math.floor(Math.min(104, 270 / Math.max(...rows.map((row) => row.textContent.length)), 162 / rows.length)) + "px";
  s.backUntil = T + seconds;
}

// つぎの文字。「げ」なら「け」でもよいことも伝える
const softer = (c) => plain(c) === c ? "" : plain(c);
const nextText = () => "「" + game.next + "」" + (softer(game.next) ? "か「" + softer(game.next) + "」" : "");

// ---- タッチしたとき ----
function touchCard(s) {
  if (!game || phase !== "play" || s.leaving || asking || boss || s.shake > T) return;
  if (s.bug) return prank(s);
  const word = words.get(s.key);
  if (!word) return ask(s);
  turnOver(s, word, 1.9);
  if (endsN(word)) return penalty(s, game.set.end, "「" + word + "」は「ん」で おわるよ！", "trap");
  if (game.next && !same(word[0], game.next)) return penalty(s, game.set.wrong, "「" + word + "」は「" + word[0] + "」からだよ。つぎは" + nextText() + "！");
  if (game.said.has(word)) return miss(s, "「" + word + "」は もう出たよ");
  accept(s, word);
}
function miss(s, text, sound = "wrong") {
  Sound.play(sound);
  s.shake = T + 0.55;
  bits.push({ ring: true, bad: true, x: s.x, y: s.y, t: 0, max: 0.6, r: Math.max(s.w, s.h) * s.sc * 0.8 });
  say(text);
}
function penalty(s, seconds, text, sound) {   // まちがい・「ん」: のこり時間がへる
  game.miss++; game.left = Math.max(0, game.left - seconds);
  miss(s, text, sound);
  if (s.trap) { s.gone = T + (nameless() ? 1.6 : 0.6); game.recent = [...game.recent.slice(-7), s.key]; }
  if (seconds) {
    const n = box("div", "minus", "−" + seconds + "びょう");
    n.style.left = clamp(s.x, 90, W - 90) + "px"; n.style.top = clamp(s.y + (nameless() ? side() * (s.y - side() > 190 ? -0.95 : 0.95) : 0), 170, H - 60) + "px";   // 裏の名前に重ねない
    n.onanimationend = () => n.remove();
    document.body.append(n);
  }
  const time = $("time"); time.classList.remove("hit"); void time.offsetWidth; time.classList.add("hit");
  tell();
}
function accept(s, word) {
  const item = { word, key: s.key, art: thumb(s.art), mine: !isSample(s.key) };
  game.chain.push(item); game.said.add(word); used.add(s.key); game.done.add(s.key); game.next = lastChar(word);
  burst(s.x, s.y, 30, 1.5); ring(s.x, s.y, 2, 0); Sound.play("ok", game.chain.length - 1);
  const chain = $("chain");
  chain.append(link(item)); chain.scrollLeft = chain.scrollWidth;
  const at = chain.lastElementChild.getBoundingClientRect();
  if (nameless()) { turnOver(s, word, Infinity); s.stay = T + 1; }   // 裏の名前を見せてから飛んでいく
  s.fly = { x: at.right - 40, y: 50, end: Math.max(T, s.stay) + 0.3 }; s.leaving = true; s.node.style.zIndex = ++zTop;
  const also = softer(game.next), lead = box("span", "", "つぎは");
  if (also) lead.append(box("small", "", "「" + also + "」もOK"));
  $("next").replaceChildren(lead, box("strong", "", game.next));
  game.wait = 0; game.tip = null;
  tell();
  if ([...pool.keys()].every((k) => game.done.has(k) || endsN(words.get(k)))) return finish("ぜんぶ つながった！");
  if (![...pool.keys()].some(playable) && !follow(game.next, []).length) return finish("つながる絵が なくなったよ");
  say("「" + word + "」 → つぎは" + nextText());
  prepareAhead();
  refill();
}

// ---- 「ん」の絵とおじゃま虫を、いつも何枚かまぜておく ----
const trapGoal = () => Math.min([...extra.keys()].filter(isTrap).length, Math.max(2, Math.round(capacity() * 0.16)));
const count = (test) => [...sprites.values()].filter((s) => !s.leaving && test(s.key)).length + [...busy].filter(test).length;
function spice() {
  if (!game || game.over) return;
  if (count(isTrap) < trapGoal()) {
    const spare = [...extra.keys()].filter((k) => isTrap(k) && !sprites.has(k) && !busy.has(k) && !game.recent.includes(k));
    // つぎの文字や、そのつぎの文字から始まる「ん」の絵を多めに出す
    const shown = showing(), soon = new Set(game.next ? [game.next, ...shown.filter((k) => usable(k) && same(words.get(k)[0], game.next)).map((k) => lastChar(words.get(k)))].map(plain) : []);
    const heads = new Set(shown.filter(isTrap).map((k) => plain(words.get(k)[0])));
    const near = spare.filter((k) => soon.has(plain(words.get(k)[0])) && !heads.has(plain(words.get(k)[0])));
    const list = near.length && Math.random() < 0.7 ? near : spare;
    if (list.length) add(list[Math.floor(rand(0, list.length))], game.opening ? rand(0.2, 1.5) : 0);
  } else if (T > game.trapAt && phase === "play") {   // ときどき入れ替える
    game.trapAt = T + 7;
    const old = [...sprites.values()].filter((s) => s.trap && !s.leaving && s.held === null && !s.enter && !(game.next && same(words.get(s.key)[0], game.next))).sort((a, b) => a.start - b.start)[0];
    if (old) { old.leaving = true; game.recent = [...game.recent.slice(-7), old.key]; }
  }
  if (count(isBug) < game.set.bugs && T > game.bugAt && !swarm && !boss) add("bug:" + (++bugNo), game.opening ? rand(0.2, 1.5) : 0);
}

// ---- おじゃま虫のいたずら ----
// ふえる: しばらく画面中を飛び回って、絵が見にくくなる / でかくなる: 真ん中をふさぐ。何度もタッチすると、やっつけられる
let swarm = null, boss = null, bugNo = 0, trick = Math.random() < 0.5, bugArt = null;
const loadBug = () => prepare("bug.svg").then((art) => { bugArt = shrink(art.canvas, 420); }, () => {});
loadBug();
function prank(s) {
  if (swarm || boss || !bugArt) return;
  for (const o of sprites.values()) if (o.bug) o.leaving = true;
  const { bugKind, swarmSec, bossHp, bossSec } = game.set;
  trick = bugKind ? bugKind === 1 : !trick;   // 両方のときは、2種類がかわりばんこに出る
  if (trick) {
    const n = Math.round(W * (floor() - ceiling()) / (side() ** 2 * 1.05));
    swarm = { born: T, end: T + swarmSec, list: Array.from({ length: n }, () => ({ x: s.x, y: s.y, tx: rand(0, W), ty: rand(ceiling(), H), size: side() * rand(0.95, 1.45), a: rand(0, 6.28), ph: rand(0, 6.28), sp: rand(0.7, 1.4), wait: rand(0, 0.5) })) };
    say("おじゃま虫が ふえちゃった！"); Sound.play("swarm");
  } else {
    boss = { hp: bossHp, max: bossHp, sc: side() / Math.max(1, Math.min(W, H - 112)), scv: 0, sq: 0, sqv: 0, x: s.x - W / 2, y: s.y - (H + 112) / 2, end: T + bossSec };
    const c = document.createElement("canvas"); c.width = bugArt.width; c.height = bugArt.height; c.getContext("2d").drawImage(bugArt, 0, 0);
    $("bossArt").replaceChildren(c); $("boss").hidden = false; $("say").classList.remove("on");
    bossText(); Sound.play("boss");
  }
}
const bossText = () => { $("bossText").textContent = "たくさんタッチして やっつけろ！ あと " + boss.hp; };
function clearPranks() { swarm = null; boss = null; $("boss").hidden = true; }
$("bossArt").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  if (!boss || boss.hp <= 0) return;
  boss.hp--; boss.sqv += 6; boss.scv -= 1.4;
  burst(e.clientX, e.clientY, 12, 1); ring(e.clientX, e.clientY, 1.2, 0);
  Sound.play(boss.hp ? "hit" : "beat", Math.round((1 - boss.hp / boss.max) * 12));
  if (boss.hp) return bossText();
  $("bossText").textContent = "やっつけた！";
  boss.end = T + 0.7;
  for (let i = 0; i < 4; i++) burst(W / 2 + rand(-0.2, 0.2) * W, H / 2 + rand(-0.15, 0.15) * H, 24, 1.8);
});
function stepPranks(dt) {
  if (boss) {
    const m = Math.min(W, H - 112), goal = boss.hp > 0 ? 0.52 + 0.4 * boss.hp / boss.max : 0, f = Math.exp(-7 * dt);
    boss.scv += ((goal - boss.sc) * 90 - boss.scv * 10) * dt; boss.sc = Math.max(0, boss.sc + boss.scv * dt);
    boss.sqv += (-boss.sq * 170 - boss.sqv * 7) * dt; boss.sq = clamp(boss.sq + boss.sqv * dt, -0.3, 0.3);
    boss.x *= f; boss.y *= f;
    const art = $("bossArt");
    art.style.width = art.style.height = m + "px";
    art.style.transform = "translate(" + boss.x.toFixed(1) + "px," + boss.y.toFixed(1) + "px) rotate(" + (Math.sin(T * 5) * 0.06).toFixed(3) + "rad) scale(" + (boss.sc * (1 + boss.sq)).toFixed(3) + "," + (boss.sc * (1 - boss.sq)).toFixed(3) + ")";
    if (T > boss.end) { if (boss.hp > 0) { say("おじゃま虫は にげていった"); Sound.play("escape"); } boss = null; $("boss").hidden = true; if (game) game.bugAt = T + 6; }
  }
  if (swarm && T > swarm.end) { swarm = null; Sound.play("escape"); if (game) game.bugAt = T + 6; }
}
function drawSwarm(dt) {
  if (!swarm) return;
  const top = ceiling(), born = swarm.born, leave = clamp((swarm.end - T) / 0.6, 0, 1);
  pen.save(); pen.beginPath(); pen.rect(0, top, W, H - top); pen.clip();   // つぎの文字の欄は隠さない
  for (const b of swarm.list) {
    const age = T - born - b.wait;
    if (age < 0) continue;
    if (age < 0.8) { const k = 1 - Math.exp(-6 * dt); b.x += (b.tx - b.x) * k; b.y += (b.ty - b.y) * k; }
    else {
      const v = side() * 1.3 * b.sp * dt;
      b.a += Math.sin(T * 1.7 * b.sp + b.ph) * 3 * dt;
      b.x += Math.cos(b.a) * v; b.y += Math.sin(b.a) * v;
      if (b.x < 0 || b.x > W) { b.a = Math.PI - b.a; b.x = clamp(b.x, 0, W); }
      if (b.y < top || b.y > H) { b.a = -b.a; b.y = clamp(b.y, top, H); }
    }
    const z = b.size * Math.min(1, 0.4 + age * 1.5) * leave, w = z * bugArt.width / longSide(bugArt), h = z * bugArt.height / longSide(bugArt);
    pen.save(); pen.translate(b.x, b.y); pen.rotate(Math.sin(T * 9 * b.sp + b.ph) * 0.22); pen.drawImage(bugArt, -w / 2, -h / 2, w, h); pen.restore();
  }
  pen.restore();
}

// ---- 名前を付ける画面 ----
function ask(s) {
  asking = s; s.askAt = T; fixed = typed = game.next;
  $("question").textContent = fixed ? "「" + fixed + "」からはじまる 名前をつけてね" : "この絵の 名前は？";
  $("picture").replaceChildren(thumb(s.art));
  prepare(s.file).then((art) => { if (asking === s) $("picture").replaceChildren(art.canvas); }, () => {});
  showTyped();
  $("ask").hidden = false; askOpened = performance.now(); Sound.play("ask");
}
function showTyped() {
  const cells = [...typed].map((c, i) => Object.assign(document.createElement("i"), { textContent: c, className: i < fixed.length ? "fixed" : "" }));
  if (typed.length < 10) cells.push(Object.assign(document.createElement("i"), { className: "blank" }));
  $("word").replaceChildren(...cells);
  $("ok").disabled = typed.length < 2;
  if (game) game.check = Math.min(game.check, T + 0.15);
}
function type(c) {
  if (typed.length >= 10 || (!typed && (c === "ん" || c === "ー"))) return;
  typed += c; showTyped();
}
function change(c) { if (c && c !== typed.slice(-1)) { typed = typed.slice(0, -1) + c; showTyped(); } }
["あいうえお", "かきくけこ", "さしすせそ", "たちつてと", "なにぬねの", "はひふへほ", "まみむめも", "や　ゆ　よ", "らりるれろ", "わをんー　"].forEach((column) => {
  for (const c of column) $("keys").append(c === "　" ? document.createElement("span") : Object.assign(document.createElement("button"), { type: "button", textContent: c, onclick: () => type(c) }));
});
$("dots").onclick = () => {
  const c = typed.slice(-1);
  if (!c) return;
  const base = c.normalize("NFD")[0], forms = [base, (base + "\u3099").normalize("NFC"), (base + "\u309a").normalize("NFC")].filter((f) => f.length === 1);
  change(forms[(forms.indexOf(c) + 1) % forms.length]);
};
$("little").onclick = () => { const c = typed.slice(-1); if (typed.length > 1) change(LITTLE[c] || LARGE[c]); };
$("erase").onclick = () => { if (typed.length > fixed.length) { typed = typed.slice(0, -1); showTyped(); } };
$("cancel").onclick = () => { asking = null; $("ask").hidden = true; };
$("ok").onclick = () => {
  const s = asking, word = typed;
  if (!s || !game) return;
  if (game.said.has(word)) { $("question").textContent = "「" + word + "」は もう出たよ。ほかの名前にしてね"; return; }
  asking = null; $("ask").hidden = true;
  if (endsN(word)) { turnOver(s, word, 1.9); return penalty(s, game.set.end, "「" + word + "」は「ん」で おわるよ！", "trap"); }
  s.name.textContent = word; s.name.classList.remove("free");
  accept(s, word);
};
// ---- 毎フレーム ----
let last = performance.now();
// しばらくつながらないときは、つながる絵を1枚だけ小さく揺らす
function tip(seconds) {
  game.wait += seconds;
  if (!game.set.hint || !game.next || game.wait < game.set.hint) return;
  const fits = (s) => s && !s.leaving && !s.enter && sprites.get(s.key) === s && usable(s.key) && same(words.get(s.key)[0], game.next);
  if (fits(game.tip)) return;
  game.tip = [...sprites.values()].filter(fits).sort((a, b) => Math.hypot(a.x - W / 2, a.y - H / 2) - Math.hypot(b.x - W / 2, b.y - H / 2))[0] || null;
  if (game.tip && !game.told) { game.told = true; say("ヒント: ゆれている絵を さがしてみよう"); }
}
const ASK_SEC = 30;   // 名前を付けている間は時計を止める(長くても30秒まで)
function tick(seconds) {
  if (phase === "count") {
    game.count -= seconds; showCount();
    if (game.count < 1) { phase = "play"; if (nameless()) say("すきな絵を タッチしてね。うらに 名前が書いてあるよ"); else if (![...real.keys()].some((k) => pool.has(k) && !words.get(k))) say("すきな絵を タッチしてね"); else say("すきな絵を タッチしてね。「？」の絵には 名前をつけられるよ"); }
  } else if (phase === "play") {
    if (game.count > 0) { game.count -= seconds; if (game.count <= 0) $("count").hidden = true; }
    const naming = asking ? T - asking.askAt : 0;
    if (asking) $("pause").textContent = naming < ASK_SEC ? "名前をつけている間は 時計がとまるよ" : "時計が うごいているよ！ のこり " + clock(Math.ceil(game.left));
    const running = !hero && !heroLoading && !covered();
    if (running && !(asking && naming < ASK_SEC)) game.left = Math.max(0, game.left - seconds);
    if (running && !asking && !boss && !swarm) tip(seconds);
    if (!game.left) finish("タイムアップ！");
  }
  if (!game) return;
  const left = Math.ceil(game.left), text = clock(left);
  if ($("time").lastChild.textContent !== text) {
    $("time").lastChild.textContent = text;
    if (phase === "play" && left > 0 && left <= 10) Sound.play("hurry", left);
  }
  document.body.classList.toggle("hurry", phase === "play" && left <= 10);
  tell();
}
function frame(now) {
  const passed = clamp((now - last) / 1000, 0, 0.5), dt = Math.min(passed, 1 / 30);   // 時計は実際の経過時間で進める
  last = now; T += dt;
  const u = unit(), size = Math.round(Math.max(46, 17 / u)) + "px";   // 絵が小さくなっても名前は読める大きさにする
  if (stage.style.getPropertyValue("--name") !== size) stage.style.setProperty("--name", size);
  for (const s of [...sprites.values()]) {
    if (s.held !== null && T - s.heldAt > 6) letGo(s);
    step(s, dt, u);
    if (T > s.fitAt && !s.hero && !s.leaving) { s.fitAt = T + 10; fit(s, u); }
  }
  if (hero) {
    if (hero.boom && T > hero.boom) { hero.boom = 0; Sound.play("arrive"); confetti(); ring(W / 2, H * 0.45, Math.min(W, H) / 130, 0); ring(W / 2, H * 0.45, Math.min(W, H) / 100, 0.18); }
    if (hero.more && T > hero.more) { hero.more = 0; confetti(); hero.s.sqv += 5; }
    if (T > hero.end) endHero();
  } else if (queue.length && !heroLoading && !document.querySelector(".sheet:not([hidden])") && !covered() && !boss && (phase === "idle" || phase === "play" && game.set.real)) nextHero();
  // 画面に収まらない枚数があるときは、少しずつ入れ替える
  if (T > swapAt) {
    swapAt = T + 8;
    const key = pickSpare(true);
    if (key && !hero && !queue.length) add(key).then(makeRoom);
    else makeRoom();
  }
  if (resultEnd && T > resultEnd) rest("ready");
  if (game && T > game.check) { game.check = T + 0.5; prepareAhead(); makeRoom(); spice(); }
  tick(passed);
  stepPranks(dt);
  drawBits(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- 管理画面の設定に合わせる ----
const lookOf = (s) => JSON.stringify([s.show, s.amount, s.size, s.off]);
server.listen("stage", {
  live(d) { live = d.id; told = ""; if (board) Sound.set(opt("sound")); followMode(); drawBar(); tell(); },
  away() { live = null; rest("idle"); Sound.set(0); },   // ほかのステージが開かれた
  board(d) {
    const old = board;
    board = d;
    if (live !== null) Sound.set(opt("sound"));
    if (old && live !== null && old.settings.sound !== opt("sound")) Sound.play("ok", 2);   // 音の大きさを変えたら、鳴らしてたしかめる
    if (known && (!old || lookOf(old.settings) !== lookOf(d.settings))) { settle(); for (const s of sprites.values()) s.fitAt = Math.min(s.fitAt, T + 0.6); }
    followMode();
    if (phase === "ready") showRanking();
    drawBar(); tell();
  },
  command(d) { command(d.action, d.settings); },
  lost() { live = null; },
});

// ---- 作品の受け取り ----
let version = null, refreshTimer;
function receive(list) {   // list: 新しい順。hide は、管理画面で「出さない」にした絵
  const shown = list.filter((w) => !w.hide && w.file), had = hasWorks, first = known === null;
  real = new Map(shown.map((w) => [w.key, w.file]));
  realWords = shown.map((w) => [w.key, w.word || ""]);
  hasWorks = shown.some((w) => !w.own);
  const fresh = first ? [] : [...real.keys()].filter((k) => !known.has(k));
  known = new Set([...(known || []), ...list.map((w) => w.key)]);
  if (had || fresh.length <= 6 && !covered()) queue.push(...fresh.reverse());   // 初めてまとめて届いたときや、管理画面でトークンを設定した直後は、登場の演出をせずに入れ替える
  settle();
}
async function refresh() {
  let stopped = false;
  try {
    if (!samples.size) samples = new Map((await server.get("/sample/state")).works.map((w) => [w.key, { word: w.word, file: w.file, trap: w.trap }]));
    const state = await server.get("/state");
    if (state.ready && state.version !== version) { receive(state.works); version = state.version; }
    $("wait").hidden = pool.size > 0;
    if (state.ready) $("wait").textContent = "新しい絵がとどくのを待っています";
  } catch { stopped = true; }
  $("error").hidden = !stopped;
  refreshTimer = setTimeout(refresh, 3000);
}
const refreshNow = () => { clearTimeout(refreshTimer); refresh(); };
refresh();

// ---- 音 ----
Sound.onready = () => tell();   // 音が出せるようになったことを、管理画面に伝える
let keyNo = 0;
document.addEventListener("click", (e) => {   // ボタン。名前を決めたときは、つながった音などが鳴る
  const b = e.target.closest && e.target.closest("button");
  if (b && b.id !== "ok") Sound.play("key", b.closest("#keys") ? keyNo++ : 4);
});

// ---- 操作 ----
let idle;
addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse") return;
  document.body.classList.add("mouse");
  clearTimeout(idle); idle = setTimeout(() => document.body.classList.remove("mouse"), 2500);
});
const full = () => { try { const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); p && p.catch(() => {}); } catch { /* 全画面にできない端末 */ } };
$("full").onclick = full;
$("full").hidden = !document.fullscreenEnabled;
const openAdmin = (byTouch) => { if (!board || !board.admins) server.openAdmin(byTouch); };   // もう開いているとき(パソコンの別ウインドウ)は、参加者がさわる画面からは何もしない
$("toAdmin").onclick = () => openAdmin();
addEventListener("keydown", (e) => {
  if (e.target.matches("input, select") || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Escape" && asking) $("cancel").click();
  if (e.key.toLowerCase() === "f" && !handheld()) full();
  if (e.key.toLowerCase() === "a") openAdmin();
  if (e.key.toLowerCase() === "n" && real.size && phase === "idle") queue.push([...real.keys()][Math.floor(rand(0, real.size))]);   // 登場の演出を試す
});
// 絵しりとりの間は管理画面のボタンを出さない。画面の左上のすみを3秒押し続けると開く
const HOLD_SEC = 3, CORNER = 110;
let hold = null;
const letHold = () => { if (hold) clearTimeout(hold.timer); hold = null; };
addEventListener("pointerdown", (e) => {
  if (resultEnd) resultEnd = Math.max(resultEnd, T + 8);   // 結果を見ている間は、ランキングに戻さない
  letHold();
  if (e.clientX > CORNER || e.clientY > CORNER || covered()) return;
  hold = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(() => {
    hold = null;
    for (const s of sprites.values()) if (s.held === e.pointerId) letGo(s);   // 押していた絵を、さわったことにしない
    openAdmin(e.pointerType !== "mouse");
  }, HOLD_SEC * 1000) };
}, true);
addEventListener("pointermove", (e) => { if (hold && e.pointerId === hold.id && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 40) letHold(); }, true);
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, letHold, true);

// ---- 権利表示 ----
$("credit").onclick = () => { $("rights").hidden = false; $("rights").scrollTop = 0; };
$("rightsClose").onclick = () => { $("rights").hidden = true; };
// 作品が出ているときは、作品を生成したアプリの名前を出す
setInterval(() => {
  const text = [...sprites.values()].some((s) => !isSample(s.key) && !isBug(s.key) && !s.key.startsWith("mine:")) ? "作品: AI Card Crafters - アイクラ - で生成 ・ " : "";
  if ($("creditText").textContent !== text) $("creditText").textContent = text;
}, 500);
