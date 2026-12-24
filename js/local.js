// 設定・記録・絵・トークンをこのタブレットの中だけに保存し、みんなの作品をAPIから直接受け取る。
// ステージ(stage.js)と管理画面(admin.html)は、window.TELIE を通してここを呼ぶ。
{
  const API = "https://ai-telie.vercel.app/api/v1/works";
  const MAX_DAYS = 365;     // 取得する範囲(日)。APIの上限は366日
  const NEAR_DAYS = 3;      // ふだんの確認で見る範囲(日)。APIの負担を減らすため、1年分は FULL_MIN 分ごとにだけ見る
  const FULL_MIN = 5;
  const KEY = "fuwafuwa-shiritori-v1", TOKEN_KEY = "fuwafuwa-shiritori-token";
  const settings = { ...DEFAULTS };
  let records = [], names = {}, hidden = new Set();   // 記録 { id, name, count, miss, seconds, at } / 絵に付けた名前 / 出さないことにした絵
  let status = null, version = 1, stage = null, admin = null;
  const refreshStage = () => { if (typeof refreshNow === "function") refreshNow(); };   // ステージ(stage.js)に、すぐ見直してもらう

  // ---- 設定・記録・名前(localStorage) ----
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); return true; } catch { return false; } };   // 保存できなくても、その場では遊べる
  try {
    const saved = JSON.parse(read(KEY)) || {};
    loadSettings(settings, saved);
    if (Array.isArray(saved.records)) records = saved.records.filter((r) => r && Number.isInteger(r.count) && Number.isInteger(r.seconds));
    if (Array.isArray(saved.hidden)) hidden = new Set(saved.hidden.map(String));
    for (const [k, v] of Object.entries(saved.names || {})) if (toKana(v) !== null) names[k] = toKana(v);
  } catch { /* 読めない記録は使わない */ }
  const save = () => write(KEY, JSON.stringify({ rev: REV, settings, records, names, hidden: [...hidden] }));

  // ---- 絵(IndexedDB)。くわえた絵と、APIから届いた作品 ----
  const pictures = new Map();        // key → { key, own: くわえた絵か, blob: 画像(なければ null), title: かなのタイトル, label: タイトル, kind, date, at }
  const links = new Map();           // key → 画像を表示するためのURL
  let works = [], titles = new Map(), kept = true;   // 画面に出す作品のkey(新しい順) / タイトル → 使っている枚数 / 絵を保存できているか
  const db = new Promise((ok, ng) => {
    const opening = indexedDB.open("fuwafuwa-shiritori", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("pictures", { keyPath: "key" });
    opening.onsuccess = () => ok(opening.result);
    opening.onerror = () => ng(opening.error);
  });
  db.catch(() => {});
  async function store(mode, act) {
    const tx = (await db).transaction("pictures", mode), asked = act(tx.objectStore("pictures"));
    await new Promise((ok, ng) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => ng(tx.error); });
    return asked.result;
  }
  const linkOf = (key) => {
    const blob = pictures.get(key)?.blob;
    if (blob && !links.has(key)) links.set(key, URL.createObjectURL(blob));
    return links.get(key) || "";
  };
  async function keep(picture) {
    pictures.set(picture.key, picture);
    try { await store("readwrite", (s) => s.put(picture)); } catch { kept = false; }
  }
  function drop(key) {
    if (pictures.get(key)?.own) hidden.delete(key);   // APIの作品は、また届いたときのために覚えておく
    pictures.delete(key); delete names[key];
    if (links.has(key)) { URL.revokeObjectURL(links.get(key)); links.delete(key); }
    store("readwrite", (s) => s.delete(key)).catch(() => {});
  }
  const own = () => [...pictures.values()].filter((p) => p.own).sort((a, b) => b.at - a.at);
  function listWorks() {
    const next = [...pictures.values()].filter((p) => !p.own && p.blob).sort((a, b) => (b.date ?? b.at) - (a.date ?? a.at)).map((p) => p.key);
    if (next.join("\n") !== works.join("\n")) { works = next; version++; }
    titles = new Map();
    for (const key of works) { const t = pictures.get(key).title; if (t) titles.set(t, (titles.get(t) || 0) + 1); }
  }
  const nameOf = (key) => {   // 付けた名前 → かなだけのタイトル(ほかの作品と重ならないとき)の順に使う
    const title = pictures.get(key)?.title;
    return names[key] ?? (titles.get(title) === 1 ? title : "");
  };
  // ---- API ----
  class TokenError extends Error {}
  class BlockedError extends Error {}
  const goodToken = (value) => /^[\x21-\x7e]+$/.test(value) && !value.endsWith("...");
  // コマンドごと貼り付けられたときは、トークンの部分だけを取り出す
  const cleanToken = (value) => { const text = String(value ?? "").trim(); return /[\s"']/.test(text) ? text.match(/telie_[\w-]+/)?.[0] ?? "" : text; };
  let token = read(TOKEN_KEY) || "";
  const kinds = new Set();
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const fmt = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("/");

  // 許可(CORS)がないときと、通信できないときは、同じ失敗に見える。相手が動いているかを試して見分ける
  async function request(url, options, seconds) {
    try { return await fetch(url, { cache: "no-store", ...options, signal: AbortSignal.timeout(seconds * 1000) }); } catch (e) {
      if (!(e instanceof TypeError)) throw new Error("応答がありません");
      const alive = await fetch(url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(10_000) }).then(() => true, () => false);
      throw alive ? new BlockedError() : new Error(navigator.onLine ? "つながりません" : "インターネットにつながっていません");
    }
  }
  async function callApi(from, to, key) {
    const res = await request(`${API}?from=${fmt(from)}&to=${fmt(to)}`, { headers: { Authorization: `Bearer ${key}` } }, 30);
    const data = await res.json().catch(() => null);
    if (data && (res.status === 401 || res.status === 403)) throw new TokenError(`トークンが使えません(${res.status})。`);
    if (!res.ok || !Array.isArray(data?.works)) throw new Error(`エラー(${res.status})`);
    return data;
  }
  // 件数が多くて途中で切られたときは、期間を半分ずつに分けて取り直す
  async function fetchRange(from, to, key) {
    const data = await callApi(from, to, key), days = Math.round((to - from) / 864e5) + 1;
    link.group = String(data.group?.name ?? "").slice(0, 40);
    for (const k of data.kinds ?? []) kinds.add(String(k));
    if (!data.truncated || days <= 1) return data.works;
    const mid = addDays(from, Math.floor(days / 2) - 1);
    return [...await fetchRange(from, mid, key), ...await fetchRange(addDays(mid, 1), to, key)];
  }
  // 項目名に依存しないよう、画像のURLと文字情報を中身から拾う
  function inspect(work) {
    const urls = [], fields = [];
    (function walk(value, key) {
      if (value === null || value === undefined || value === "") return;
      if (typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, k);
      else if (typeof value === "string" && /^(https?:\/\/|\/[^\/\s]|data:image\/)/.test(value)) urls.push(new URL(value, API).href);
      else fields.push([key, String(value)]);
    })(work, "");
    const id = work?.id ?? work?.workId ?? work?.work_id ?? work?._id ?? work?.uuid;
    const date = fields.find(([k, v]) => /(At|_at|[dD]ate|[dD]ay)$/.test(k) && !Number.isNaN(Date.parse(v)));
    const title = fields.find(([k]) => /^(title|name|workTitle|workName|characterName|yomi|kana|reading|titleKana|title_kana)$/i.test(k));
    // 署名付きURLは毎回変わるので、IDか「?より前」で同じ作品かどうかを見分ける
    const key = "work:" + (id !== undefined && id !== null ? id : urls.length ? urls[0].split("?")[0] : JSON.stringify(fields));
    return { key, urls, date: date ? Date.parse(date[1]) : null, title: toKana(title?.[1]) || "", label: String(title?.[1] ?? "").slice(0, 60), kind: fields.map(([, v]) => v).find((v) => kinds.has(v)) || "" };
  }
  async function download(urls) {   // 画像でなければ null
    for (const url of urls) {
      const res = await request(url, {}, 60);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (!blob.type || /^(image\/|(application|binary)\/octet-stream)/.test(blob.type)) return shrinkPicture(blob);
    }
    return null;
  }

  // ---- 作品の確認を続ける ----
  // turn: トークンが変わるたびに増える。古い確認の結果を使わないための番号
  let turn = 0, wake = () => {}, lastTry = 0, lastFull = 0, wide = false;   // wide: 新しい作品が、最近の日付で届かない
  const link = { group: "", ok: false, error: "", stuck: false, progress: "", at: 0 };   // stuck: 人が直さないと進まない
  const later = new Map();           // 取得できなかった画像 → { n: 失敗した回数, at: 次に試す時刻 }
  const blockedText = (who) => `${who}が、このページ(${location.origin})からの読み込みを許可していません。APIの担当の方に許可を頼んでください。`;

  async function check(mine) {
    const to = addDays(new Date(), 1), near = addDays(to, 1 - NEAR_DAYS), full = wide || Date.now() - lastFull > FULL_MIN * 60e3;
    const look = async (a, b) => (await fetchRange(a, b, token)).map(inspect);
    const recent = await look(near, to), older = full ? await look(addDays(to, 1 - MAX_DAYS), addDays(near, -1)) : [];
    if (mine !== turn) return;
    if (lastFull && older.some((w) => !pictures.has(w.key) && !later.has(w.key))) wide = true;
    if (full) lastFull = Date.now();
    const found = new Map([...older, ...recent].map((w) => [w.key, w]));
    const todo = [...found.values()].filter((w) => !pictures.has(w.key) && !(later.get(w.key)?.at > Date.now())), total = todo.length;
    let done = 0, blocked = false;
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let w; mine === turn && (w = todo.shift());) {
        try {
          const blob = await download(w.urls);
          if (mine !== turn) return;
          await keep({ key: w.key, own: false, blob, title: w.title, label: w.label, kind: w.kind, date: w.date, at: Date.now() });
          later.delete(w.key);
        } catch (e) {
          if (e instanceof BlockedError) blocked = true;
          const n = (later.get(w.key)?.n ?? 0) + 1;
          later.set(w.key, { n, blocked: e instanceof BlockedError, at: Date.now() + Math.min(2 ** n, 30) * 30e3 });
        }
        if (total > 5) { link.progress = `作品を取り込んでいます(${++done} / ${total})`; share(); }
      }
    }));
    if (mine !== turn) return;
    for (const w of found.values()) {   // タイトルなどが変わったとき
      const p = pictures.get(w.key);
      if (p && ["title", "label", "kind", "date"].some((k) => (p[k] ?? "") !== (w[k] ?? ""))) { await keep({ ...p, title: w.title, label: w.label, kind: w.kind, date: w.date }); version++; }
    }
    if (full) {   // APIから消えた作品は、このタブレットからも消す
      for (const p of [...pictures.values()]) if (!p.own && !found.has(p.key)) drop(p.key);
      for (const key of later.keys()) if (!found.has(key)) later.delete(key);
    }
    listWorks();
    blocked ||= [...later.values()].some((x) => x.blocked);
    Object.assign(link, { ok: true, at: Date.now(), stuck: blocked, error: blocked ? blockedText("画像のサーバー") : later.size ? `画像 ${later.size}枚を取得できませんでした。あとでもう一度試します。` : "" });
  }
  async function loop(mine) {
    let slow = 0;   // うまくいかないときに空ける間隔(秒)。0 のときは設定どおり
    while (token && mine === turn) {
      lastTry = Date.now();
      try { await check(mine); slow = 0; } catch (e) {
        if (mine !== turn) return;
        // APIがエラーを返すときは間隔を空ける(最長5分)。つながらないだけなら、戻ったらすぐ気づけるように空けない
        slow = e instanceof TokenError ? 300 : /^エラー/.test(e.message) ? Math.min(Math.max(slow, settings.interval) * 2, 300) : 0;
        if (e instanceof TokenError) Object.assign(link, { stuck: true, error: e.message + "トークンを設定し直してください。" });
        else if (e instanceof BlockedError) Object.assign(link, { stuck: true, error: blockedText("作品のAPI") });
        else Object.assign(link, { stuck: false, error: `作品のAPI: ${e.message}。自動でもう一度試します。` });
      }
      if (mine !== turn) return;
      link.progress = "";
      save(); share(); refreshStage();
      for (let left; mine === turn && (left = lastTry + Math.max(slow, settings.interval) * 1000 - Date.now()) > 0;) await new Promise((ok) => { wake = ok; setTimeout(ok, left); });   // 待っている間に設定が変わったら、待つ時間を決め直す
    }
  }
  function restart() {
    turn++; wake(); later.clear(); lastFull = 0; wide = false;
    Object.assign(link, { group: "", ok: false, error: "", stuck: false, progress: "", at: 0 });
    share();
    loop(turn);
  }
  // 通信が戻ったときや、画面をつけ直したときは、すぐに確認する
  const checkNow = () => { lastTry = 0; wake(); };
  const hurry = () => { if (!document.hidden && Date.now() - lastTry > 5_000) checkNow(); };
  addEventListener("online", hurry);
  document.addEventListener("visibilitychange", hurry);

  const first = store("readonly", (s) => s.getAll()).then((all) => { for (const p of all) pictures.set(p.key, p); listWorks(); }, () => { kept = false; });
  first.then(() => { share(); refreshStage(); loop(turn); });

  // ---- ステージと管理画面からの用件 ----
  const list = () => [...own().map((p) => p.key), ...works].map((key) => { const p = pictures.get(key); return { key, file: key, word: nameOf(key), own: p.own, hide: hidden.has(key), label: p.label || "", kind: p.kind || "", date: p.date ?? p.at }; });
  let shared = 0;
  function share() {
    const board = {
      token: { from: token ? "file" : "", group: link.group, ok: link.ok, error: link.error, stuck: link.stuck, progress: link.progress, at: link.at, count: works.length },   // トークンの値そのものは渡さない
      settings: { ...settings }, status, version, stages: 1, admins: admin ? 1 : 0, ranking: rankingOf(records, settings.seconds).slice(0, 10), latest: records.length ? records[records.length - 1].id : null,
    };
    const turn = ++shared;
    if (stage) stage.board(board);
    if (admin && turn === shared) admin(board);   // ステージが様子を返してきて、もっと新しい内容を伝えたあとなら、古い内容は送らない
  }
  const ACTIONS = {
    "/command": ({ action }) => { stage.command({ action, settings: { ...settings } }); },
    "/settings": (input) => { const before = settings.interval; mergeSettings(settings, input); save(); share(); if (settings.interval !== before) wake(); },
    "/check": () => { lastFull = 0; checkNow(); },
    "/status": (input) => { status = input; share(); },
    "/record": ({ count, miss, seconds }) => {
      const record = { id: Date.now().toString(36) + "-" + records.length, name: settings.player, count, miss, seconds, at: Date.now() };
      records.push(record);
      settings.player = "";   // 次の人のために空にする
      save(); share();
      return { id: record.id, rank: rankingOf(records, seconds).indexOf(record) + 1 };
    },
    "/record/change": (input) => {
      if (input.clear === true) records = records.filter((r) => r.seconds !== settings.seconds);   // いまの制限時間の記録をすべて消す
      const record = records.find((r) => r.id === input.id);
      if (record && input.remove === true) records = records.filter((r) => r !== record);
      else if (record) record.name = cleanName(input.name);
      save(); share();
    },
    "/token": async (input) => {
      if (input.remove === true) {   // トークンを消すときは、取り込んだ作品もこのタブレットから消す
        token = ""; write(TOKEN_KEY, "");
        restart();
        for (const p of [...pictures.values()]) if (!p.own) drop(p.key);
        listWorks(); save(); share(); refreshStage();
        return;
      }
      const next = cleanToken(input.token), today = addDays(new Date(), 0);
      if (!goodToken(next)) return { fail: "トークンを読み取れません。telie_ から始まる文字列を、最後まで貼り付けてください。" };
      let unchecked = false;
      try { await callApi(today, today, next); } catch (e) {
        if (e instanceof TokenError) return { fail: "このトークンは使えませんでした。設定は変えていません。" };
        unchecked = true;   // つながらないだけのときは保存しておき、あとで自動で試す
      }
      token = next;
      if (!write(TOKEN_KEY, token)) kept = false;
      navigator.storage?.persist?.().catch(() => {});   // 自動で消されにくくする
      restart();
      return { unchecked };
    },
  };

  const samples = new Map(SAMPLES.map((s) => [s.file, "data:image/svg+xml," + encodeURIComponent(s.svg)]));
  const changed = () => { version++; save(); share(); };
  window.TELIE = {
    image: (file) => samples.get(file) || linkOf(file),
    async get(url) {
      if (url === "/sample/state") return { works: SAMPLES.filter((s) => s.word).map((s) => ({ key: "sample:" + s.word, word: s.word, trap: s.trap, file: s.file })) };
      await first;
      return { ready: true, version, works: list() };
    },
    async post(url, body) {
      const result = await ACTIONS[url](body) || {};
      return { ok: !result.fail, json: async () => result, text: async () => result.fail || "" };
    },
    listen(role, on) { stage = on; setTimeout(() => { on.live({ id: 1 }); share(); }); },
    openAdmin() { openPanel(); },
    setAdmin(fn) { admin = fn; share(); },
    compareToken: (value) => !token ? "none" : value === token ? "same" : "other",
    // ---- 管理画面の「作品」から ----
    async works() { await first; return list(); },
    picture: (key) => pictures.get(key)?.blob || "",
    picturesKept: () => kept,
    async addPicture(file) {
      const blob = await shrinkPicture(file);
      await keep({ key: "mine:" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6), own: true, blob, title: "", date: null, at: Date.now() });
      changed();
    },
    namePicture(key, value) {   // 使えない名前なら null を返し、何も変えない
      const word = toKana(value);
      if (word === null || !pictures.has(key)) return null;
      names[key] = word; changed();
      return word;
    },
    hidePicture(key, hide) { if (hide) hidden.add(key); else hidden.delete(key); changed(); },
    removePicture(key) { if (pictures.get(key)?.own) drop(key); changed(); },
    clearPictures() { for (const p of own()) drop(p.key); changed(); },
  };
}
