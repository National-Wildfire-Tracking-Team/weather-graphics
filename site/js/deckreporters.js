/* Producer Deck: field reporters.
   The Deck's Field reporters panel is the graphics console's panel (reporters.js: live previews from the SRT relay,
   Reporters… / Relay settings…) with a "Put on air" button under every reporter.
   Put on air uses only the OBS remote control the Deck already has (obsremote.js → bc_obs_command, controller only,
   checked and audited on the server, run by the OBS bridge): it SHOWS the reporter's source in its OBS scene, HIDES the
   other reporters' sources in that scene, then switches OBS to that scene (in Studio Mode: puts it in Preview, and the
   producer presses TAKE). It never changes a source's address, so OBS needs one source per reporter.
   Which OBS source is a reporter's: automatically the first source whose name contains the reporter's stream name or
   display name (e.g. "Reporter · Kyle Field"), or the one picked with "OBS source…" (saved in this browser). */
(function () {
  const { h } = NS.ui;
  const KEY = name => 'nwtt.reporter.obs.' + name;
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const LIVE = st => /^LIVE/.test(st || '');

  function saved(name) { try { const v = JSON.parse(localStorage.getItem(KEY(name)) || 'null'); return v && v.scene && v.source ? v : null; } catch (e) { return null; } }
  function save(name, v) { try { if (v) localStorage.setItem(KEY(name), JSON.stringify({ scene: v.scene, source: v.source })); else localStorage.removeItem(KEY(name)); } catch (e) {} }

  /* The OBS source for a reporter in a scene list ([{ name, items: [{ name, id, enabled }] }]):
     { scene, source, item, auto } or null. A saved pick wins while OBS still has it. */
  function resolve(rep, scenes) {
    const pick = saved(rep.name);
    if (pick) { const sc = scenes.find(s => s.name === pick.scene), it = sc && (sc.items || []).find(i => i.name === pick.source); if (it) return { scene: sc.name, source: it.name, item: it, auto: false, missing: false }; }
    const keys = [norm(rep.name), norm(rep.label)].filter(k => k.length >= 3);
    for (const sc of scenes) for (const it of sc.items || []) { const n = norm(it.name); if (keys.some(k => n.includes(k))) return { scene: sc.name, source: it.name, item: it, auto: true, missing: false }; }
    return pick ? { scene: pick.scene, source: pick.source, item: null, auto: false, missing: true } : null;
  }

  /* mount(sync, toast) → the reporters panel (box, refresh, dispose), or null where WebRTC is unavailable. */
  function mount(sync, toast) {
    if (typeof RTCPeerConnection !== 'function' || !NS.Reporters) return null;
    const busy = new Set();
    const obs = () => sync.obs;
    const why = link => {
      const o = obs(); if (!o) return 'OBS remote control is not available here';
      if (sync.ended()) return 'This session has ended';
      const r = o.reason(); if (r) return r;
      if (!sync.isController()) return 'Take control of the session to switch OBS';
      if (!link) return 'No OBS source for this reporter yet: press "Add to OBS" in the OBS bridge on the OBS computer, or pick one with "OBS source…"';
      if (link.missing) return 'OBS no longer has "' + link.source + '" in "' + link.scene + '"';
      return null;
    };
    const onAir = link => { const o = obs(); return !!(o && link && link.item && link.item.enabled && o.program() === link.scene); };

    async function putOnAir(rep, state) {
      const o = obs(), link = resolve(rep, o ? o.scenes() : []), w = why(link); if (w) { toast(w, 'err'); return; }
      if (!LIVE(state) && !(await NS.ui.confirm('Put on air', (rep.label || rep.name) + ' is not streaming right now (' + (state || 'offline') + '). OBS will show black or a frozen picture. Put them on air anyway?', 'Put on air', true))) return;
      // The other reporters' sources in the same scene, so only one reporter shows at a time.
      const others = (panel.reporters() || []).filter(r => r.name !== rep.name).map(r => resolve(r, o.scenes()))
        .filter(l => l && l.item && l.scene === link.scene && l.item.enabled && l.item.id !== link.item.id);
      busy.add(rep.name); panel.refresh();
      try {
        if (!link.item.enabled) await o.source(link.scene, link.source, 'show');
        for (const l of others) await o.source(l.scene, l.source, 'hide');
        if (o.studio()) { if (o.preview() !== link.scene && o.program() !== link.scene) await o.setPreview(link.scene); }
        else if (o.program() !== link.scene) await o.scene(link.scene);
        toast(o.studio() && o.program() !== link.scene ? (rep.label || rep.name) + ' is in OBS Preview: press TAKE to put them on air.' : (rep.label || rep.name) + ' is on air.', 'ok', 4000);
      } catch (e) { toast(NS.Cloud.msg(e), 'err'); }
      finally { busy.delete(rep.name); panel.refresh(); }
    }

    async function pickSource(rep) {
      const o = obs(), k = o ? o.known() : { scenes: [] }, cur = saved(rep.name);
      if (!k.scenes.length) { toast((o && o.listNote()) || 'OBS has not reported its scenes yet.', 'err'); return; }
      const sel = h('select', { id: 'rpObsPick', style: 'width:100%' },
        h('option', { value: '' }, 'Automatic: a source named after the reporter'),
        k.scenes.map(sc => h('optgroup', { label: sc.name }, (sc.items || []).map(it => h('option', { value: JSON.stringify([sc.name, it.name]), selected: !!(cur && cur.scene === sc.name && cur.source === it.name) }, it.name)))));
      const auto = resolve({ name: rep.name, label: rep.label }, k.scenes.map(sc => sc)), autoNote = cur ? null : auto && auto.auto ? 'Found automatically: ' + auto.scene + ' › ' + auto.source : 'Nothing in OBS is named after ' + (rep.label || rep.name) + ' (' + rep.name + ') yet.';
      const ok = await NS.ui.dialog('OBS source for ' + (rep.label || rep.name), h('div', { style: 'max-width:520px' },
        h('p', { class: 'hint' }, 'Put on air shows this source in its scene, hides the other reporters\' sources in that scene and switches OBS to it. Each reporter needs their own source in OBS (Media Source with their SRT read address).'),
        sel, autoNote ? h('p', { class: 'hint' }, autoNote) : null,
        !k.live ? h('p', { class: 'hint' }, 'OBS is not connected: this is the last scene list it reported.') : null,
        h('p', { class: 'hint' }, 'Saved in this browser only.')), [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true }]);
      if (!ok) return;
      if (!sel.value) save(rep.name, null); else { const [scene, source] = JSON.parse(sel.value); save(rep.name, { scene, source }); }
      panel.refresh();
    }

    const panel = NS.Reporters.panel({ id: 'dkReporters', compact: true, session: sync.id, extra(rep) {
      const btn = h('button', { class: 'btn sm primary dk-rp-air', 'data-rp-air': rep.name }, 'Put on air'), note = h('div', { class: 'hint dk-rp-note' });
      const link = h('button', { class: 'btn sm', 'data-rp-link': rep.name, title: 'Which OBS source is this reporter', onclick: () => pickSource(rep) }, 'OBS source…');
      let state = 'offline';
      btn.addEventListener('click', () => { if (btn.classList.contains('off')) { toast(btn.dataset.why, 'warn', 4000); return; } putOnAir(rep, state); });
      return { el: h('div', { class: 'dk-rp' }, h('div', { class: 'row' }, btn, link), note), update(st) {
        state = st; const o = obs(), l = resolve(rep, o ? o.scenes() : []), w = why(l), air = onAir(l), b = busy.has(rep.name);
        btn.textContent = b ? 'Switching…' : air ? 'ON AIR' : o && o.studio() ? 'Put in OBS preview' : 'Put on air';
        btn.classList.toggle('onair', air); btn.classList.toggle('off', !!w && !air); btn.dataset.why = w || ''; btn.disabled = b || air;
        btn.setAttribute('aria-disabled', w || air ? 'true' : 'false'); btn.title = air ? 'On air in OBS (' + l.scene + ')' : w || 'Show ' + l.source + ' and switch OBS to ' + l.scene;
        note.textContent = l ? 'OBS: ' + l.scene + ' › ' + l.source + (l.auto ? ' (found by name)' : '') + (l.missing ? ' — missing in OBS' : '') : (o && o.bridges.length ? 'No OBS source for this reporter yet: the OBS bridge on the OBS computer offers to add it.' : '');
      } };
    } });
    return panel;
  }

  NS.DeckReporters = { mount, resolve };
})();
