// ---- QRコードでトークンを設定する(QRコードは qr.html で作る) ----
const scan = $("scan"), video = $("scanVideo");
let camera = null, scanTimer, scanUntil = 0, onScanMain = null, scanBack = false;   // scanBack: 終わったら管理画面に戻る
// QRコードの中身は「このページのアドレス#token=…」か、トークンそのもの
const tokenIn = (text) => (String(text).match(/^(?:https?:\/\/\S*#token=)?(telie_[\w-]+)$/) || [])[1] || "";
function showScan(title, note, main, sub) {   // main: [ボタンの文字, 押したときの動き]
  scan.hidden = false; video.hidden = !camera;
  $("scanTitle").textContent = title; $("scanNote").textContent = note;
  $("scanMain").hidden = !main; $("scanClose").hidden = !sub;
  if (main) { $("scanMain").textContent = main[0]; onScanMain = main[1]; }
  if (sub) $("scanClose").textContent = sub;
}
function stopCamera() {
  clearTimeout(scanTimer);
  if (camera) for (const track of camera.getTracks()) track.stop();
  camera = null; video.srcObject = null; video.hidden = true;
}
function closeScan() { stopCamera(); scan.hidden = true; if (scanBack) { scanBack = false; openPanel(); } }
$("scanClose").onclick = closeScan;
$("scanMain").onclick = () => onScanMain();
async function openScan(back) {
  if (back === true) scanBack = true;
  showScan("カメラを準備しています…", "", null, "やめる");
  try {
    if (!window.jsQR) await new Promise((ok, ng) => document.head.append(Object.assign(document.createElement("script"), { src: "lib/jsQR.js", onload: ok, onerror: ng })));
    const found = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } } });
    camera = found;
    if (scan.hidden) return stopCamera();   // 待っている間に閉じられた
    video.srcObject = camera;
    await video.play();
    scanUntil = Date.now() + 90_000;        // カメラをつけたままにしない
    showScan("QRコードを カメラに 見せてください", "", null, "やめる");
    look();
  } catch (e) {
    stopCamera();
    if (scan.hidden) return;
    showScan("カメラを使えませんでした", (e.name === "NotAllowedError" ? "タブレットの設定で、このページにカメラを許可してください。" : e.name === "NotFoundError" ? "カメラが見つかりません。" : "") + "管理画面の「アイクラ」に、トークンを入力することもできます。", ["もう一度", () => openScan()], "とじる");
  }
}
const frameOf = document.createElement("canvas");
function look() {
  if (!camera) return;
  if (Date.now() > scanUntil) return closeScan();
  const k = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight, 1)), w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
  if (w && h) {
    frameOf.width = w; frameOf.height = h;
    const g = frameOf.getContext("2d", { willReadFrequently: true });
    g.drawImage(video, 0, 0, w, h);
    const hit = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" }), token = hit && tokenIn(hit.data);
    if (token) { stopCamera(); return applyToken(token); }
    if (hit && hit.data) $("scanNote").textContent = "これは、トークンのQRコードではないようです。";
  }
  scanTimer = setTimeout(look, 200);
}
async function applyToken(token) {
  showScan("確認しています…", "");
  const res = await TELIE.post("/token", { token }), result = await res.json();
  if (!res.ok) return showScan("設定できませんでした", result.fail, ["もう一度 読み取る", () => openScan()], "とじる");
  // iPadでは、Safariとホーム画面のアイコンで保存場所が別になる
  const twice = navigator.standalone === false ? "ホーム画面のアイコンから使うときは、アイコンから開いて、管理画面の「アイクラ」→「QRコードで設定」で もう一度読み取ってください。" : "";
  showScan("トークンを 設定しました", (result.unchecked ? "いまはAPIにつながらないため、使えるかどうかは まだ確かめていません。" : "作品を取り込んでいます。") + twice, [scanBack ? "管理画面にもどる" : "はじめる", closeScan]);
}
// タブレットのカメラで読み取って、リンクから開いたとき
function tokenFromAddress() {
  if (!location.hash.startsWith("#token=")) return;
  const token = tokenIn(location.hash.slice(7));
  history.replaceState(null, "", location.pathname + location.search);   // トークンをアドレスに残さない
  if (!token) return showScan("QRコードを読み取れませんでした", "もう一度 読み取ってください。", null, "とじる");
  const now = TELIE.compareToken(token);
  if (now === "same") return showScan("トークンは もう設定されています", "", ["はじめる", closeScan]);
  if (now === "other") return showScan("トークンを 入れ替えますか？", "このタブレットには、別のトークンが入っています。", ["入れ替える", () => applyToken(token)], "そのままにする");
  applyToken(token);
}
addEventListener("hashchange", tokenFromAddress);
tokenFromAddress();
