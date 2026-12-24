// 効果音。音源ファイルは使わず、その場で音を作る(Web Audio)。ブラウザの決まりで、画面に一度さわるまでは鳴らない
const Sound = (() => {
  const LEVEL = [0, 0.25, 0.55, 1];    // 管理画面の「音の大きさ」: なし・小・中・大
  const STEP = [0, 2, 4, 7, 9];        // ドレミソラ。どの順で鳴っても、にごらない
  const note = (i) => 523.25 * 2 ** (Math.floor(i / 5) + STEP[((i % 5) + 5) % 5] / 12);   // 0: ド

  // 音の部品。t は鳴らし始める時刻
  function kit(c, dest, t) {
    const shape = (node, at, sec, gain, attack) => {
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(gain, t + at + attack);
      g.gain.exponentialRampToValueAtTime(0.0008, t + at + sec);
      node.connect(g); g.connect(dest);
      node.start(t + at); node.stop(t + at + sec + 0.02);
      node.onended = () => g.disconnect();
    };
    return {
      tone(from, { at = 0, to = from, sec = 0.2, gain = 0.3, type = "sine", attack = 0.006, shake = 0 } = {}) {
        const o = c.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(from, t + at);
        if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t + at + sec * 0.85);
        if (shake) {   // 羽音のようにふるわせる
          const l = c.createOscillator(), d = c.createGain();
          l.frequency.value = shake; d.gain.value = from * 0.12;
          l.connect(d); d.connect(o.frequency); l.start(t + at); l.stop(t + at + sec);
        }
        shape(o, at, sec, gain, attack);
      },
      noise(freq, { at = 0, sec = 0.2, gain = 0.2 } = {}) {
        const b = c.createBuffer(1, Math.ceil(c.sampleRate * sec), c.sampleRate), d = b.getChannelData(0), s = c.createBufferSource(), f = c.createBiquadFilter();
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        s.buffer = b; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 0.8;
        s.connect(f);
        const g = c.createGain();
        g.gain.setValueAtTime(gain, t + at); g.gain.exponentialRampToValueAtTime(0.0001, t + at + sec);
        f.connect(g); g.connect(dest); s.start(t + at); s.onended = () => g.disconnect();
      },
    };
  }
  function limiter(c) {   // 重なって大きくなりすぎたところだけを抑え、割れないようにする
    const l = c.createDynamicsCompressor();
    l.threshold.value = -9; l.knee.value = 6; l.ratio.value = 16; l.attack.value = 0.002; l.release.value = 0.12;
    return l;
  }
  const bell = (k, i, at, sec = 0.5, gain = 0.24) => { k.tone(note(i), { at, sec, gain, type: "triangle" }); k.tone(note(i) * 2, { at, sec: sec * 0.6, gain: gain * 0.35 }); };

  const LIST = {
    tap: (k) => k.tone(700, { to: 420, sec: 0.09, gain: 0.16 }),                                         // 何もない場所、ゲーム中にさわった瞬間
    touch: (k, n) => { k.tone(note(n % 5) * 0.6, { to: note(n % 5), sec: 0.2, gain: 0.34 }); bell(k, n % 5 + 5, 0.07, 0.3, 0.1); },   // 絵にさわった
    key: (k, n) => k.tone(note(n % 10) * 0.75, { sec: 0.12, gain: 0.22, type: "triangle" }),              // 文字やボタン
    ask: (k) => { bell(k, 2, 0, 0.25, 0.2); bell(k, 4, 0.12, 0.35, 0.2); },                              // 名前を付ける画面
    arrive: (k) => { [0, 2, 3, 5, 7, 8, 10].forEach((i, x) => bell(k, i, x * 0.075, 0.7, 0.2)); k.noise(6500, { sec: 0.9, gain: 0.1 }); bell(k, 5, 1.2, 0.9, 0.2); bell(k, 8, 1.2, 0.9, 0.16); },   // 新しい絵
    count: (k) => bell(k, 0, 0, 0.3, 0.32),
    go: (k) => { bell(k, 5, 0, 0.7, 0.32); bell(k, 8, 0, 0.7, 0.2); },
    ok: (k, n) => { const i = Math.min(n, 9); bell(k, i, 0, 0.28, 0.28); bell(k, i + 2, 0.09, 0.45, 0.28); },   // 続くほど高くなる
    wrong: (k) => { for (const at of [0, 0.15]) { k.tone(196, { at, sec: 0.13, gain: 0.13, type: "square" }); k.tone(185, { at, sec: 0.13, gain: 0.13, type: "square" }); } },
    trap: (k) => { k.tone(740, { to: 130, sec: 0.7, gain: 0.26, type: "triangle", shake: 9 }); k.tone(150, { at: 0.62, to: 70, sec: 0.3, gain: 0.32, type: "triangle" }); k.noise(300, { at: 0.62, sec: 0.2, gain: 0.3 }); },
    swarm: (k) => { [150, 187, 226].forEach((f, i) => k.tone(f, { at: i * 0.16, to: f * 1.25, sec: 1.9, gain: 0.07, type: "sawtooth", attack: 0.12, shake: 23 + i * 5 })); },
    boss: (k) => { [0, 0.24, 0.48].forEach((at, i) => { k.tone(130 + i * 20, { at, to: 82, sec: 0.34, gain: 0.2, type: "sawtooth" }); k.noise(240, { at, sec: 0.22, gain: 0.3 }); }); },
    hit: (k, n) => { k.tone(260 + n * 42, { to: 130 + n * 24, sec: 0.12, gain: 0.34, type: "triangle" }); k.noise(1100, { sec: 0.06, gain: 0.25 }); },   // たたくほど高くなる
    beat: (k) => { [0, 2, 3, 5].forEach((i, x) => bell(k, i, x * 0.09, 0.4, 0.28)); k.noise(3000, { at: 0.27, sec: 0.6, gain: 0.16 }); },
    escape: (k) => k.tone(330, { to: 820, sec: 0.35, gain: 0.16, type: "triangle", shake: 14 }),
    hurry: (k, left) => k.tone(left <= 3 ? 1175 : 880, { sec: left <= 3 ? 0.22 : 0.12, gain: 0.26, type: "triangle" }),
    end: (k) => { for (const at of [0, 0.22]) k.tone(1568, { at, sec: at ? 0.75 : 0.16, gain: 0.17, type: "triangle", shake: 28 }); },   // 笛
    zero: (k) => { bell(k, 3, 0, 0.4, 0.22); bell(k, 2, 0.2, 0.4, 0.22); bell(k, 0, 0.4, 0.7, 0.22); },
    result: (k) => { [[0, 0], [0, 0.14], [0, 0.28], [3, 0.42]].forEach(([i, at]) => bell(k, i, at, at > 0.4 ? 1.1 : 0.22, 0.28)); bell(k, 5, 0.42, 1.1, 0.2); bell(k, 2, 0.42, 1.1, 0.16); },
    best: (k) => { LIST.result(k); [5, 7, 8, 10, 12].forEach((i, x) => bell(k, i, 0.95 + x * 0.08, 0.9, 0.2)); k.noise(6500, { at: 0.95, sec: 1.1, gain: 0.1 }); },   // 1位
  };

  let ctx = null, out = null, level = 0, missed = null, before = {};
  const running = () => Boolean(ctx && ctx.state === "running");
  const api = {
    LIST, kit, limiter, onready: () => {},
    locked: () => level > 0 && !running(),   // さわってもらうのを待っている
    set(n) {
      level = LEVEL[n] === undefined ? 0 : n;
      if (out) out.gain.value = LEVEL[level];
    },
    play(name, n = 0) {
      if (!level) return;
      const now = performance.now();
      if (!running()) { missed = { name, n, now }; return; }
      if (now - (before[name] || 0) < 35) return;   // 何本もの指で同時にさわっても、うるさくしない
      before[name] = now;
      try { LIST[name](kit(ctx, out, ctx.currentTime + 0.005), n); } catch { /* 音が出せなくても、遊びは止めない */ }
    },
  };
  function ready() {
    if (!running()) return;
    if (missed && performance.now() - missed.now < 700) api.play(missed.name, missed.n);   // 最初の1回も鳴るようにする
    missed = null;
    api.onready();
  }
  function unlock(e) {
    if (running() || (e.type === "pointerdown" && e.pointerType !== "mouse")) return;   // 指のときは、離した瞬間から音を出せる
    try {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const last = limiter(ctx);
        out = ctx.createGain(); out.gain.value = LEVEL[level];
        out.connect(last); last.connect(ctx.destination);
        ctx.onstatechange = ready;
      }
      ctx.resume().then(ready, () => {});
    } catch { /* 音を出せないブラウザ */ }
  }
  for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) addEventListener(type, unlock, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && ctx && !running()) ctx.resume().catch(() => {}); });   // ほかのアプリから戻ったとき
  return api;
})();
