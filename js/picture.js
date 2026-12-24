// 画像の読み込みと、大きさの調整
async function loadImage(src) {
  const img = new Image();
  await new Promise((ok, ng) => { img.onload = ok; img.onerror = () => ng(new Error("画像を開けません")); img.src = src; });
  return img;
}
// 絵のまわりの、すけている余白を除いた範囲
function inkBox(img) {
  const iw = img.naturalWidth || 300, ih = img.naturalHeight || 300, k = Math.min(1, 160 / Math.max(iw, ih));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, c.width, c.height);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (px[(y * c.width + x) * 4 + 3] > 16) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) { x0 = y0 = 0; x1 = c.width - 1; y1 = c.height - 1; }
  const x = Math.max(0, x0 - 1) / c.width * iw, y = Math.max(0, y0 - 1) / c.height * ih;
  return { x, y, w: Math.min(c.width, x1 + 2) / c.width * iw - x, h: Math.min(c.height, y1 + 2) / c.height * ih - y };
}
const LONG_SIDE = 900;   // 保存する画像の長いほうの辺(px)
// 画像を小さくする。撮影場所などの付加情報もここで消える
async function shrinkPicture(blob) {
  const url = URL.createObjectURL(blob), c = document.createElement("canvas");
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth || 600, h = img.naturalHeight || 600, k = Math.min(1, LONG_SIDE / Math.max(w, h));
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const make = (type, quality) => new Promise((ok, ng) => c.toBlob((made) => made ? ok(made) : ng(new Error("画像を作れません")), type, quality));
    const webp = await make("image/webp", 0.86);
    if (webp.type === "image/webp") return webp;
    const s = document.createElement("canvas"); s.width = s.height = 64;   // SafariはWebPを作れないので、すけている絵はPNG、ほかはJPEGにする
    const g = s.getContext("2d"); g.drawImage(c, 0, 0, 64, 64);
    return g.getImageData(0, 0, 64, 64).data.some((v, i) => i % 4 === 3 && v < 250) ? webp : make("image/jpeg", 0.88);
  } finally { URL.revokeObjectURL(url); setTimeout(() => { c.width = c.height = 0; }); }
}
