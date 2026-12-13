/* QR codes (join link, Larix setup) via qrcode-generator 1.4.4 (Kazuhiko Arase, MIT), loaded on first use, pinned with SRI.
   NS.qr(text, px) -> Promise<HTMLImageElement> (an SVG data image, crisp at any size). */
(function () {
  window.NS = window.NS || {};
  const LIB = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', SRI = 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';
  let loading = null;
  const load = () => loading || (loading = new Promise((res, rej) => {
    if (window.qrcode) return res();
    const s = document.createElement('script'); s.src = LIB; s.integrity = SRI; s.crossOrigin = 'anonymous';
    s.onload = () => res(); s.onerror = () => { loading = null; rej(new Error('Could not load the QR code library.')); }; document.head.append(s);
  }));
  NS.qr = async function (text, px = 220) {
    await load();
    const q = window.qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
    const n = q.getModuleCount(), cell = Math.max(2, Math.floor(px / (n + 8)));
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(q.createSvgTag(cell, cell * 4));
    img.width = img.height = (n + 8) * cell; img.alt = 'QR code'; img.style.background = '#fff'; img.style.borderRadius = '6px';
    return img;
  };
})();
