// ページの中に出す管理画面。admin.html を枠の中に開き、用件の受け渡しをする
const panel = $("panel"), panelClose = $("panelClose");
const CALLS = ["works", "picture", "addPicture", "namePicture", "hidePicture", "removePicture", "clearPictures", "picturesKept"];   // 枠の中から頼める仕事
let adminFrame = null, frameReady = false;
const sendFrame = (data) => { if (adminFrame && adminFrame.contentWindow) adminFrame.contentWindow.postMessage(data, location.origin); };
function loadFrame() {
  frameReady = false;
  adminFrame = Object.assign(document.createElement("iframe"), { src: "admin.html", title: "管理画面" });
  $("panelBody").replaceChildren(adminFrame);
}
setTimeout(() => { if (!adminFrame) loadFrame(); }, 1500);   // 先に読み込んでおくと、通信が切れているときも開ける
function openPanel() {
  if (!panel.hidden) return closePanel();
  if (!frameReady) loadFrame();
  panel.hidden = false;
  if (frameReady) attach();
}
const attach = () => TELIE.setAdmin((board) => sendFrame({ board }));
function closePanel() {
  panel.hidden = true;
  TELIE.setAdmin(null);
  window.focus();   // キー操作がステージに届くように戻す
}
panelClose.onclick = closePanel;
addEventListener("message", async (e) => {
  if (!adminFrame || e.source !== adminFrame.contentWindow || e.origin !== location.origin || !e.data) return;
  const { n, hello, close, url, body = {}, call, args = [] } = e.data;
  if (hello) { frameReady = true; if (!panel.hidden) attach(); return; }
  if (close) return closePanel();
  if (url === "/scan") { closePanel(); return openScan(true); }
  if (CALLS.includes(call)) {
    try { sendFrame({ reply: n, value: await TELIE[call](...args) }); } catch (error) { sendFrame({ reply: n, error: error.message || "できませんでした" }); }
    if (call !== "picture" && call !== "works") refreshNow();
    return;
  }
  if (!["/command", "/settings", "/record/change", "/check", "/token"].includes(url)) return;
  const res = await TELIE.post(url, body);
  sendFrame({ reply: n, value: { ok: res.ok, text: await res.text() } });
  if (url === "/command" && body.action === "start") closePanel();   // 絵が隠れないように、始まったら閉じる
});
