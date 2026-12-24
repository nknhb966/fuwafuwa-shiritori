// 管理画面の窓口。外側のページ(tablet.js)に用件を伝え、返事と最新の様子を受け取る
{
  let seq = 0, onBoard = null;
  const waiting = new Map();
  const send = (data) => parent.postMessage(data, location.origin);
  const ask = (data) => new Promise((ok, ng) => { waiting.set(++seq, [ok, ng]); send({ n: seq, ...data }); });
  addEventListener("message", (e) => {
    if (e.source !== parent || e.origin !== location.origin || !e.data) return;
    if (e.data.board && onBoard) onBoard(e.data.board);
    const [ok, ng] = waiting.get(e.data.reply) || [];
    waiting.delete(e.data.reply);
    if (ok) { if (e.data.error) ng(new Error(e.data.error)); else ok(e.data.value); }
  });
  const call = (name) => (...args) => ask({ call: name, args });
  const svg = new Map(SAMPLES.map((s) => [s.file, "data:image/svg+xml," + encodeURIComponent(s.svg)]));
  window.TELIE = {
    framed: true,                              // ページの中に開いている
    close: () => send({ close: true }),
    async post(url, body) { const { ok, text } = await ask({ url, body }); return { ok, text: async () => text }; },
    listen(role, on) { onBoard = on.board; send({ hello: true }); },
    samples: async () => SAMPLES.filter((s) => s.word).map((s) => ({ word: s.word, trap: Boolean(s.trap), file: s.file })),
    works: call("works"), addPicture: call("addPicture"), namePicture: call("namePicture"), hidePicture: call("hidePicture"), removePicture: call("removePicture"), clearPictures: call("clearPictures"), picturesKept: call("picturesKept"),
    async picture(file) {                      // <img> で使えるアドレスを返す
      if (svg.has(file)) return svg.get(file);
      const found = await ask({ call: "picture", args: [file] });
      return typeof found === "string" ? found : URL.createObjectURL(found);
    },
  };
}
