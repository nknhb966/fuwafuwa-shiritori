// 設定の範囲と初期値、名前のそろえ方、順位のつけ方
const RANGE = {
  seconds: [30, 600], wrong: [0, 60], end: [0, 60],                                  // 制限時間、まちがいで減る秒数、「ん」で減る秒数
  hint: [0, 60],                                                                     // この秒数つながらないと、正解の絵を揺らす(0 は出さない)
  result: [5, 120],                                                                  // 結果を出しておく秒数
  bugs: [0, 6], bugKind: [0, 2], swarmSec: [3, 20], bossHp: [3, 40], bossSec: [5, 40],   // おじゃま虫: 数、種類(0 両方・1 ふえる・2 大きくなる)、ふえている秒数、やっつける回数、逃げるまでの秒数
  sound: [0, 3], show: [0, 2],                                                       // 音の大きさ、通常の画面に出す絵(0 作品・1 作品と見本・2 見本)
  amount: [0, 60], size: [60, 180], speed: [30, 300],                                // 同時に漂う枚数(0 は画面に合わせる)、大きさ(%)、速さ(%)
  interval: [5, 300],                                                                // 新しい作品を確認する間隔(秒)
};
const SWITCHES = ["shiritori", "real", "names"];                                     // 絵しりとりの画面にする、しりとりに作品をまぜる、絵の下に名前を出す
const DEFAULTS = { shiritori: false, seconds: 120, wrong: 3, end: 10, hint: 10, result: 20, bugs: 2, bugKind: 0, swarmSec: 8, bossHp: 12, bossSec: 15, sound: 2, show: 0, amount: 0, size: 100, speed: 100, interval: 15, real: true, names: false, off: [], player: "" };   // off: 使わない見本の絵
// むずかしさ: まとめて変える設定
const LEVELS = {
  easy: { seconds: 180, wrong: 0, end: 5, hint: 5, bugs: 1, swarmSec: 5, bossHp: 6 },
  normal: Object.fromEntries(["seconds", "wrong", "end", "hint", "bugs", "swarmSec", "bossHp"].map((k) => [k, DEFAULTS[k]])),
  hard: { seconds: 90, wrong: 5, end: 15, hint: 0, bugs: 3, swarmSec: 10, bossHp: 18 },
};
const cleanName = (value) => [...String(value ?? "").replace(/\s+/g, " ").trim()].slice(0, 12).join("");
// しりとりに使う名前。ひらがなにそろえ、使えないものは null
function toKana(value) {
  const word = String(value ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  return !word || (/^[ぁ-ゖ][ぁ-ゖー]{0,19}$/.test(word) && !/^[んぁぃぅぇぉっゃゅょゎゕゖ]/.test(word)) ? word : null;
}
function mergeSettings(settings, input) {
  if (input?.reset === true) Object.assign(settings, DEFAULTS, { off: [], shiritori: settings.shiritori, player: settings.player });
  for (const [k, [min, max]] of Object.entries(RANGE)) if (Number.isInteger(input?.[k])) settings[k] = Math.min(max, Math.max(min, input[k]));
  if (settings.amount && settings.amount < 8) settings.amount = 8;
  for (const k of SWITCHES) if (typeof input?.[k] === "boolean") settings[k] = input[k];
  if (typeof input?.player === "string") settings.player = cleanName(input.player);
  if (Array.isArray(input?.off)) settings.off = [...new Set(input.off.filter((word) => typeof word === "string" && word.length <= 20))].slice(0, 400);
}
// 保存してある設定を読む。rev が合わないときは、「絵の下に名前を出す」を最初の値にする
const REV = 2;
function loadSettings(settings, saved) {
  const { names, ...rest } = saved?.settings || {};
  mergeSettings(settings, saved?.rev >= REV ? { ...rest, names } : rest);
}
// 制限時間が同じ記録どうしで比べる。枚数が同じなら、おてつきが少ないほう、先に出したほうが上
const rankingOf = (records, seconds) => records.filter((r) => r.seconds === seconds).sort((a, b) => b.count - a.count || a.miss - b.miss || a.at - b.at);
// しりとりのつながり方
const LARGE = { "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お", "っ": "つ", "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "ゎ": "わ", "ゕ": "か", "ゖ": "け" };
const lastChar = (word) => { const c = word.replace(/ー+$/, "").slice(-1); return LARGE[c] || c; };   // のばす音は1つ前、小さい字は大きい字にする
const same = (a, b) => plain(a) === plain(b);                                                          // 「か」と「が」は同じ扱い
function plain(c) { const base = c.normalize("NFD")[0]; return LARGE[base] || { "を": "お", "ゐ": "い", "ゑ": "え" }[base] || base; }
