/* Producer Deck: graphics from the shared library.
   The Deck's Graphics panel shows this session's graphics Preview and what is on air (the same session the graphics
   console #/live/<id>/graphics controls), and adds a graphic from the shared library (cloud `projects`) to the Preview.
   The graphic is rendered here at 1920×1080 with the Studio's own export engine (loaded on first use, so the Deck stays
   light until then) and goes through the same preview dialog and server checks as the graphics console
   (NS.Live.previewDialog → bc_create_preview: editors only approved projects; producers any). Nothing goes on air until
   Take Live, which asks for confirmation like the console does (bc_publish: controller only, version-checked). */
(function () {
  const C = () => NS.Cloud;
  // Studio modules the export engine needs, in index.html order (UI/view-only modules are left out).
  const ENGINE = ['https://cdnjs.cloudflare.com/ajax/libs/fabric.js/5.3.1/fabric.min.js',
    '/js/grib2.js', '/js/modelcore.js', '/js/models.js', '/js/focus.js', '/js/legend.js', '/js/editor.js', '/js/charts.js',
    '/js/templates.js', '/js/formats.js', '/js/alerttext.js', '/js/gif.js', '/js/export.js', '/js/cloudprojects.js', '/js/live.js'];
  let engine = null;
  function loadEngine() {
    if (engine) return engine;
    const one = src => new Promise((res, rej) => {
      if ([...document.scripts].some(s => s.src && s.src.endsWith(src))) return res();
      const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src.split('/').pop() + '. Check the connection and try again.'));
      document.head.append(s);
    });
    engine = (async () => {
      for (const src of ENGINE) await one(src);
      if (!NS.assetMeta) NS.assetMeta = new Map();
      try { (await NS.Store.all('assets')).forEach(a => { NS.assetMeta.set(a.id, a); NS.assetCache.set(a.id, a.dataUrl); }); } catch (e) {}
    })();
    engine.catch(() => { engine = null; });
    return engine;
  }
  const hexToUrl = hex => { const s = String(hex).replace(/^\\x/, ''), u = new Uint8Array(s.length / 2); for (let i = 0; i < u.length; i++) u[i] = parseInt(s.substr(i * 2, 2), 16); return URL.createObjectURL(new Blob([u], { type: 'image/png' })); };
  const is169 = c => c && c.w && c.h && Math.abs(c.w / c.h - 16 / 9) < 0.01;

  class DeckGraphics {
    constructor(sync, toast) { this.sync = sync; this.id = sync.id; this.toast = toast; this.s = null; this.revs = new Map(); this.imgs = new Map(); this.subs = new Set(); this.busy = false; }
    on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
    emit() { this.subs.forEach(f => { try { f(); } catch (e) {} }); }
    async start() {
      await this.load();
      this.chan = C().client.channel('dkgfx-' + this.id + '-' + Math.random().toString(36).slice(2, 8))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'broadcast_sessions', filter: 'id=eq.' + this.id }, () => this.load().catch(() => {}))
        .subscribe();
      this.poll = setInterval(() => this.load().catch(() => {}), 5000);
      return this;
    }
    stop() { clearInterval(this.poll); if (this.chan) C().client.removeChannel(this.chan); }
    async load() {
      const r = await C().client.from('broadcast_sessions').select('id,title,status,version,controller_id,preview_revision_id,live_revision_id').eq('id', this.id).maybeSingle();
      if (r.error) throw r.error; if (!r.data) return;
      const need = [r.data.preview_revision_id, r.data.live_revision_id].filter(x => x && !this.revs.has(x));
      if (need.length) {
        const v = await C().client.from('broadcast_revisions').select('id,name,overlay,expires_at,created_at,created_by,project_id').in('id', need);
        (v.data || []).forEach(x => this.revs.set(x.id, x));
        await Promise.all(need.map(id => this.image(id)));
      }
      const before = JSON.stringify(this.s); this.s = r.data; this.loaded = true;
      if (JSON.stringify(this.s) !== before || need.length) this.emit();
    }
    async image(rid) {
      if (!rid) return null; if (this.imgs.has(rid)) return this.imgs.get(rid);
      const r = await C().client.from('render_images').select('png').eq('revision_id', rid).maybeSingle();
      const u = r.error || !r.data ? null : hexToUrl(r.data.png); this.imgs.set(rid, u); return u;
    }
    preview() { return this.s && this.s.preview_revision_id ? this.revs.get(this.s.preview_revision_id) || null : null; }
    live() { return this.s && this.s.live_revision_id ? this.revs.get(this.s.live_revision_id) || null : null; }
    ended() { return !this.s || ['ended', 'archived'].includes(this.s.status); }
    canPreview() { return !this.ended() && C().can('admin', 'producer', 'editor', 'guest'); }
    isController() { return !!(this.s && C().user && this.s.controller_id === C().user.id); }

    /* ---------- the shared library ---------- */
    async library() {
      const { h } = NS.ui, onlyApproved = !C().can('admin', 'producer', 'guest');   // producer-link guests produce this session like a producer
      const q = h('input', { type: 'search', id: 'dkGfxSearch', placeholder: 'Search the shared library', 'aria-label': 'Search', style: 'flex:1' });
      const appr = h('input', { type: 'checkbox', id: 'dkGfxApproved', checked: true, disabled: onlyApproved });   // approved first for everyone; producers may untick it
      const grid = h('div', { class: 'dk-gfx-lib', id: 'dkGfxLib' }), msg = h('p', { class: 'hint' }, 'Loading…');
      let picked = null, seq = 0, close = null;
      const fetchRows = async () => {
        const my = ++seq; msg.textContent = 'Loading…'; msg.hidden = false;
        let x = C().client.from('projects').select('id,name,category,approval,version,thumb,updated_at,canvas:data->canvas').is('deleted_at', null);
        if (appr.checked) x = x.eq('approval', 'approved');
        if (q.value.trim()) x = x.ilike('name', '%' + q.value.trim().replace(/[%_,()]/g, ' ') + '%');
        const r = await x.order('updated_at', { ascending: false }).limit(60);
        if (my !== seq) return;
        if (r.error) { msg.textContent = C().msg(r.error); return; }
        const rows = r.data || [];
        msg.textContent = rows.length ? '' : appr.checked ? 'No approved graphics match. Untick "Approved only" to see drafts' + (onlyApproved ? ' (producers only).' : '.') : 'No shared graphics match.';
        msg.hidden = !!rows.length;
        grid.replaceChildren(...rows.map(p => {
          const ok = is169(p.canvas), why = ok ? '' : 'Not 16:9 (' + (p.canvas ? p.canvas.w + '×' + p.canvas.h : 'unknown size') + '): make a 1920×1080 variant in the editor first.';
          return h('button', { class: 'dk-gfx-card', 'data-project': p.id, disabled: !ok, title: why || 'Add "' + p.name + '" to the graphics preview',
            onclick: () => { picked = p; close && close(); } },
            h('div', { class: 'dk-gfx-thumb', style: p.thumb ? 'background-image:url("' + p.thumb + '")' : '' }, p.thumb ? null : 'No thumbnail'),
            h('b', {}, p.name), h('span', { class: 'tag ' + (p.approval === 'approved' ? 'ok' : p.approval === 'changes' ? 'err' : 'warn') }, p.approval === 'approved' ? '✓ approved' : p.approval),
            ok ? null : h('span', { class: 'hint' }, 'not 16:9'));
        }));
      };
      let t = 0; q.oninput = () => { clearTimeout(t); t = setTimeout(fetchRows, 250); }; appr.onchange = fetchRows;
      const body = h('div', { style: 'width:760px;max-width:92vw' },
        h('p', {}, 'Pick a graphic from the shared library. It is rendered at 1920×1080 and goes to this session\'s ', h('b', {}, 'graphics Preview'), '; nothing changes on air until Take Live.'),
        h('div', { class: 'lms-row' }, q, h('label', { style: 'display:flex;gap:6px;align-items:center' }, appr, 'Approved only')), msg, grid,
        onlyApproved ? h('p', { class: 'hint' }, 'As a Graphics Editor you can preview approved shared graphics; a producer takes them live.') : null);
      fetchRows();
      const done = NS.ui.dialog('Add a graphic to the preview', body, [{ label: 'Cancel', value: false }]);
      close = () => { const d = body.closest('dialog'); if (d) d.dispatchEvent(new Event('cancel', { cancelable: true })); };   // ui.dialog resolves on 'cancel'
      await done;
      if (picked) await this.addToPreview(picked);
    }
    async addToPreview(row) {
      if (this.busy) return; this.busy = true; this.emit();
      try {
        this.toast('Loading the graphics engine…');
        await loadEngine();
        const r = await C().client.from('projects').select('*').eq('id', row.id).single(); if (r.error) throw r.error;
        await NS.CloudProjects.pullAssets(r.data.data.assetRefs);
        const p = Object.assign(NS.blankProject(1920, 1080, r.data.name, r.data.category), r.data.data, { name: r.data.name, category: r.data.category });
        const s = await C().client.from('broadcast_sessions').select('*').eq('id', this.id).single(); if (s.error) throw s.error;
        const rv = await NS.Live.previewDialog(p, s.data, { id: r.data.id, version: r.data.version });
        if (rv) await this.load();
      } catch (e) { this.toast(C().msg(e), 'err', 9000); }
      finally { this.busy = false; this.emit(); }
    }

    /* ---------- on air (same server functions and confirmations as the graphics console) ---------- */
    async publish(mode) {
      const pv = this.preview(), lv = this.live(), { h } = NS.ui;
      const conf = mode === 'clear' ? ['Clear Graphic', 'Remove the graphic from every OBS output of this session now?', 'Clear Graphic', true]
        : [mode === 'take' ? 'Take Live' : 'Update Live', 'Put "' + (pv && pv.name) + '" on air' + (lv ? ', replacing "' + lv.name + '"' : '') + '?', mode === 'take' ? 'Take Live' : 'Update Live', false];
      if (!(await NS.ui.dialog(conf[0], h('p', {}, conf[1]), [{ label: 'Cancel', value: false }, { label: conf[2], value: true, primary: !conf[3], danger: conf[3] }]))) return;
      try {
        await this.load();
        const r = mode === 'clear' ? await C().client.rpc('bc_clear', { p_session: this.id, p_expected_version: this.s.version })
          : await C().client.rpc('bc_publish', { p_session: this.id, p_revision: this.s.preview_revision_id, p_mode: mode, p_expected_version: this.s.version });
        if (r.error) throw r.error;
        this.toast(mode === 'clear' ? 'Graphic cleared.' : 'Graphic is live.', 'ok'); await this.load();
      } catch (e) { this.toast(C().msg(e), 'err', 9000); }
    }

    /* ---------- the Deck panel ---------- */
    draw(box) {
      const { h } = NS.ui; if (!box) return;
      const pv = this.preview(), lv = this.live(), ctl = this.isController(), sameAsLive = pv && lv && pv.id === lv.id;
      const expired = r => r && r.expires_at && Date.parse(r.expires_at) <= Date.now();
      const slot = (label, r, cls, id) => h('div', { class: 'dk-gfx-slot ' + cls, id },
        h('div', { class: 'dk-gfx-img', style: r && this.imgs.get(r.id) ? 'background-image:url("' + this.imgs.get(r.id) + '")' : '' }, h('span', { class: 'lms-badge' }, label)),
        h('div', { class: 'dk-gfx-name' }, r ? r.name : 'Nothing', expired(r) ? h('span', { class: 'tag err' }, 'expired') : null));
      const why = ctl ? '' : 'Take control of the session to put graphics on air.';
      box.replaceChildren(
        h('div', { class: 'lms-row' }, h('h3', { style: 'margin:0;flex:1' }, 'Graphics'),
          h('button', { class: 'btn sm primary', id: 'dkGfxAdd', disabled: !this.canPreview() || this.busy, onclick: () => this.library() }, this.busy ? 'Rendering…' : '+ From library'),
          h('a', { class: 'btn sm', href: '/#/live/' + this.id + '/graphics', target: '_blank', rel: 'noopener', title: 'Open the full graphics console' }, 'Console')),
        !this.loaded ? h('p', { class: 'hint' }, 'Loading…') : h('div', { class: 'dk-gfx-slots' }, slot('PREVIEW', pv, 'pv', 'dkGfxPreview'), slot('ON AIR', lv, 'live', 'dkGfxLive')),
        this.loaded ? h('div', { class: 'lms-row' },
          h('button', { class: 'btn primary', id: 'dkGfxTake', title: why, disabled: !ctl || !pv || sameAsLive || expired(pv) || this.ended(), onclick: () => this.publish(lv ? 'update' : 'take') }, lv ? 'Update Live' : 'Take Live'),
          h('button', { class: 'btn danger', id: 'dkGfxClear', title: why, disabled: !ctl || !lv || this.ended(), onclick: () => this.publish('clear') }, 'Clear')) : null,
        this.loaded && !ctl && !this.ended() ? h('p', { class: 'hint' }, why) : null);
    }
  }
  NS.DeckGraphics = { DeckGraphics, loadEngine };
})();
