/* Alert text on the graphic: the NWS alert's own wording, split into WHAT / WHERE / WHEN / IMPACTS / WHAT TO DO, drawn as an
   NWTT panel beside the map (NWS Alert Graphics → "Show the alert text").
   Source of each section, in order of preference:
     WHAT / WHERE / WHEN / IMPACTS: the "* WHAT..." style bullets of the alert description (long-fused products);
       short-fused warnings use "HAZARD..." / "IMPACT..." lines and the first paragraph ("At 315 PM CDT, ...") instead;
     WHERE otherwise: the alert's area list; WHEN otherwise: its onset / end times;
     WHAT TO DO: the first paragraph of the alert's instruction text.
   Nothing is reworded. Long sections are shortened at a sentence or comma and marked "…"; every section is a template field,
   so it can be edited (or blanked to hide it) in the project's Fields tab. */
(function () {
  const clean = s => String(s || '').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').replace(/^\.+|\s+$/g, '').trim();
  const SECTIONS = [['what', 'WHAT'], ['where', 'WHERE'], ['when', 'WHEN'], ['impacts', 'IMPACTS'], ['todo', 'WHAT TO DO']];
  /* Times in the issuing office's own zone: the offset in the NWS timestamp, named from the alert headline (e.g. "CST"). */
  const ZONE = /\b(EST|EDT|CST|CDT|MST|MDT|PST|PDT|AKST|AKDT|HST|AST|CHST|SST)\b/;
  let zoneHint = '';
  const fmtTime = t => {
    const ms = Date.parse(t); if (isNaN(ms)) return ''; const m = /([+-])(\d\d):(\d\d)$/.exec(String(t));
    if (!m) return new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).replace(/,/g, '').toUpperCase();
    const off = (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]), d = new Date(ms + off * 60000);
    const hr = d.getUTCHours(), mi = String(d.getUTCMinutes()).padStart(2, '0'), wd = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getUTCDay()], mo = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getUTCMonth()];
    return wd + ' ' + mo + ' ' + d.getUTCDate() + ' ' + ((hr + 11) % 12 + 1) + ':' + mi + ' ' + (hr < 12 ? 'AM' : 'PM') + ' ' + (zoneHint || 'UTC' + m[1] + (+m[2]) + (m[3] !== '00' ? ':' + m[3] : ''));
  };
  const areaList = s => { const a = String(s || '').split(/;\s*/).filter(Boolean); return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] + '.' : a.join(''); };

  function sections(a) {
    zoneHint = (ZONE.exec(String(a.headline || '')) || [])[1] || '';
    const d = String(a.description || '').replace(/\r/g, ''), out = {};
    const re = /\*\s*(WHAT|WHERE|WHEN|IMPACTS)\.\.\.([\s\S]*?)(?=\n\s*\*\s*[A-Z][A-Z ]+\.\.\.|\n\s*\n|$)/g; let m;
    while ((m = re.exec(d))) { const k = m[1] === 'IMPACTS' ? 'impacts' : m[1].toLowerCase(); if (!out[k]) out[k] = clean(m[2]); }
    if (!out.what) { const hz = /(?:^|\n)\s*HAZARD\.\.\.([\s\S]*?)(?=\n\s*\n|\n\s*[A-Z][A-Z ]+\.\.\.|$)/.exec(d); if (hz) out.what = clean(hz[1]); }
    if (!out.impacts) { const im = /(?:^|\n)\s*IMPACTS?\.\.\.([\s\S]*?)(?=\n\s*\n|$)/.exec(d); if (im) out.impacts = clean(im[1]); }
    if (!out.what) { const para = d.split(/\n\s*\n/).map(clean).find(p => p && !/^\*?\s*[A-Z][A-Z ]+\.\.\.\s*$/.test(p) && !/^(HAZARD|SOURCE|IMPACTS?)\.\.\./.test(p)); if (para) out.what = para.replace(/^\*\s*/, ''); }
    if (!out.where && a.areaDesc) out.where = areaList(a.areaDesc);
    if (!out.when) { const on = a.onset && Date.parse(a.onset) > Date.now() ? fmtTime(a.onset) : '', end = fmtTime(a.ends || a.expires); out.when = on && end ? 'From ' + on + ' until ' + end + '.' : end ? 'Until ' + end + '.' : ''; }
    const ins = String(a.instruction || '').replace(/\r/g, '').split(/\n\s*\n/).map(clean).filter(Boolean); if (ins.length) out.todo = ins[0];
    SECTIONS.forEach(([k]) => { if (out[k]) out[k] = out[k].replace(/^\.+\s*/, ''); });
    return out;
  }
  /* Cut at the last sentence end (or comma / semicolon) before max characters. */
  function shorten(s, max) {
    if (!s || s.length <= max) return s;
    const cut = s.slice(0, max), p = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('. '));
    if (p > max * 0.45) return cut.slice(0, p + 1) + ' …';
    const c = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf('; '));
    return (c > max * 0.45 ? cut.slice(0, c) : cut.slice(0, cut.lastIndexOf(' '))) + ' …';
  }
  const source = a => (zoneHint = (ZONE.exec(String(a.headline || '')) || [])[1] || '', 0) || [String(a.sender || '').replace(/^NWS\s*/i, 'NWS '), a.sent ? 'issued ' + fmtTime(a.sent) : ''].filter(Boolean).join(' · ').toUpperCase();

  /* Panel objects (JSON) at x, y, width w, within maxH. Returns {objects, fields, defs}. Text sizes shrink to fit; sections are
     shortened only if the smallest size still does not fit. */
  function panel(brand, sec, o) {
    const B = brand.fonts.body, keys = SECTIONS.filter(([k]) => sec[k]).map(([k]) => k), text = {}; keys.forEach(k => { text[k] = shorten(sec[k], 330); });
    const pad = 26, iw = o.w - pad * 2 - 10, src = o.source || '';
    const meas = (t, size, weight) => { const tb = new fabric.Textbox(t || ' ', { width: iw, fontSize: size, fontFamily: B, fontWeight: weight, lineHeight: 1.18 }); return tb.height; };
    let size = 26, layout;
    const tryLayout = () => { const ls = Math.max(15, Math.round(size * 0.68)), gap = Math.round(size * 0.75); let y = pad, rows = [];
      keys.forEach(k => { const lh = meas('X', ls, 700), bh = meas(text[k], size, 500); rows.push({ k, ly: y, by: y + lh + 4, bh }); y += lh + 4 + bh + gap; });
      const sh = src ? meas(src, 15, 600) + 6 : 0; return { ls, rows, h: y - gap + pad + sh, sh }; };
    for (let guard = 0; guard < 40; guard++) {
      layout = tryLayout(); if (layout.h <= o.maxH) break;
      if (size > 17) { size -= 1; continue; }
      const k = keys.reduce((a, b) => text[a].length >= text[b].length ? a : b); const t = text[k].replace(/ …$/, '');   // still too tall: trim the longest section
      if (t.length < 80) break; text[k] = shorten(t, Math.floor(t.length * 0.8));
    }
    const objs = [], add = obj => { const j = obj.toObject(NS.PROPS); j.id = NS.uid('o'); objs.push(j); return j; };
    const H = Math.min(o.maxH, layout.h), X = o.x, Y = o.y;
    add(new fabric.Rect({ left: X, top: Y, width: o.w, height: H, fill: o.navy, opacity: 0.92, name: 'Alert text panel', showIf: 'alertText' }));
    add(new fabric.Rect({ left: X, top: Y, width: 8, height: H, fill: o.accent, name: 'Alert text accent', showIf: 'alertText' }));
    layout.rows.forEach(r => {
      const lab = SECTIONS.find(s => s[0] === r.k)[1];
      add(new fabric.Textbox(lab, { left: X + pad + 10, top: Y + r.ly, width: iw, fontFamily: B, fontSize: layout.ls, fontWeight: 700, fill: o.accent, charSpacing: 120, name: 'Alert ' + lab.toLowerCase() + ' label', showIf: 'alertText' }));
      add(new fabric.Textbox(text[r.k], { left: X + pad + 10, top: Y + r.by, width: iw, fontFamily: B, fontSize: size, fontWeight: 500, fill: o.ink, lineHeight: 1.18, name: 'Alert ' + lab.toLowerCase(), fieldKey: 'alert_' + r.k, showIf: 'alertText' }));
    });
    if (src) add(new fabric.Textbox(src, { left: X + pad + 10, top: Y + H - pad - layout.sh + 6, width: iw, fontFamily: B, fontSize: 15, fontWeight: 600, fill: o.muted, charSpacing: 30, name: 'Alert text source', fieldKey: 'alertSource', showIf: 'alertText' }));
    const fields = { alertText: true, alertSource: src }; keys.forEach(k => { fields['alert_' + k] = text[k]; });
    const defs = [{ key: 'alertText', label: 'Show alert text panel', type: 'checkbox' }].concat(keys.map(k => ({ key: 'alert_' + k, label: 'Alert text: ' + SECTIONS.find(s => s[0] === k)[1], type: 'textarea' })), [{ key: 'alertSource', label: 'Alert text: source line', type: 'text' }]);
    return { objects: objs, fields, defs, width: o.w, height: H, shortened: keys.filter(k => text[k] !== sec[k]) };
  }

  NS.AlertText = { SECTIONS, sections, shorten, panel, source };
})();
