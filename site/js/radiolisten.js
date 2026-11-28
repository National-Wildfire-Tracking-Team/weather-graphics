/* Listen live (free): transcribe an online scanner feed or a scanner's audio output in the browser, with no receiver hardware and no API key.
   Source: a browser tab playing a feed (Broadcastify, an agency stream, OpenMHz's player…) shared with getDisplayMedia + "Share tab audio",
   or an audio input (a scanner's headphone jack into the line-in/mic) with getUserMedia.
   Audio is cut into transmissions by a simple energy detector, resampled to 16 kHz and transcribed by Whisper in a Web Worker
   (js/whisper-worker.js). Lines that mention fire/smoke/evacuation-type words are saved as browser-local scanner notes, so they are
   classified, geocoded and mapped exactly like pasted notes. Nothing is uploaded; the audio itself is never stored. */
(function () {
  const KEEP = /fire|smoke|burn|flame|acre|tanker|air ?attack|copter|helicopter|dozer|hand ?crew|evacuat|shelter in place|closure|hazmat|haz mat|gas leak|spill|rate of spread|spot fire|structure|wildland|vegetation|brush|grass/i;
  const JUNK = /^(thank you\.?|thanks for watching!?|you|\.+|bye\.?|\[.*\]|\(.*\)|\s*)$/i;
  const MODELS = { 'tiny.en': 'onnx-community/whisper-tiny.en', 'base.en': 'onnx-community/whisper-base.en' };

  /* Transmission detector: feed RMS-sized frames, get segments back. Pure, exposed for tests.
     Starts when a frame is louder than max(minThr, 3 x noise floor), ends after `hang` seconds of quiet or at `maxLen` seconds. */
  function segmenter(rate, opts) {
    const o = Object.assign({ minThr: 0.01, hang: 1.0, maxLen: 28, minLen: 0.8, pre: 0.3 }, opts || {});
    let floor = 0.005, on = false, buf = [], quiet = 0, pre = [], preLen = 0;
    const out = [];
    const flush = () => { const n = buf.reduce((s, b) => s + b.length, 0); if (n / rate >= o.minLen) { const a = new Float32Array(n); let k = 0; buf.forEach(b => { a.set(b, k); k += b.length; }); out.push(a); } buf = []; on = false; quiet = 0; };
    return {
      push(frame) {
        let s = 0; for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
        const rms = Math.sqrt(s / frame.length), thr = Math.max(o.minThr, floor * 3), dur = frame.length / rate;
        if (!on) {
          floor = floor * 0.95 + rms * 0.05;
          pre.push(frame); preLen += dur; while (preLen - pre[0].length / rate > o.pre) { preLen -= pre[0].length / rate; pre.shift(); }
          if (rms > thr) { on = true; buf = pre.slice(); pre = []; preLen = 0; quiet = 0; }
        } else {
          buf.push(frame); quiet = rms > thr ? 0 : quiet + dur;
          const len = buf.reduce((t, b) => t + b.length, 0) / rate;
          if (quiet >= o.hang || len >= o.maxLen) flush();
        }
        return out.splice(0);
      },
      end() { if (on) flush(); return out.splice(0); }
    };
  }
  function resample(a, from, to) {
    if (from === to) return a;
    const r = from / to, n = Math.floor(a.length / r), o = new Float32Array(n);
    for (let i = 0; i < n; i++) { const s = Math.floor(i * r), e = Math.min(a.length, Math.floor((i + 1) * r)); let t = 0; for (let j = s; j < e; j++) t += a[j]; o[i] = t / Math.max(1, e - s); }
    return o;
  }

  /* Worker-backed transcriber (replaceable in tests with useTranscriber). */
  let worker = null, ready = null, seq = 0; const waiting = new Map();
  function whisper(model, onStatus) {
    if (!worker) {
      worker = new Worker('js/whisper-worker.js', { type: 'module' });
      worker.onmessage = e => { const m = e.data;
        if (m.type === 'progress') onStatus && onStatus('Downloading speech model… ' + m.pct + '%');
        else if (m.type === 'ready') ready && ready.res();
        else if (m.type === 'text' || m.type === 'error') { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.type === 'text' ? w.res(m.text) : w.rej(new Error(m.message)); } else if (m.type === 'error' && ready) ready.rej(new Error(m.message)); } };
      worker.onerror = e => { if (ready) ready.rej(new Error(e.message || 'Speech worker failed to start')); };
    }
    if (!ready || ready.model !== model) { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); ready = { p, res, rej, model }; worker.postMessage({ type: 'load', model: MODELS[model] || model }); }
    return {
      ready: ready.p,
      run: audio => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej }); worker.postMessage({ type: 'asr', id, audio }, [audio.buffer]); })
    };
  }
  let custom = null;
  const L = NS.RadioListen = { segmenter, resample, KEEP, MODELS, active: null, log: [], useTranscriber: fn => { custom = fn; } };

  /* start({source:'tab'|'input', rxInfo, model, label, onLine(entry), onStatus(text, level)}) */
  L.start = async function (o) {
    if (L.active) throw new Error('Already listening');
    const status = (t, lvl) => o.onStatus && o.onStatus(t, lvl || '');
    let stream;
    if (o.source === 'tab') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) throw new Error('This browser cannot share tab audio. Use Chrome or Edge.');
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include' });
      stream.getVideoTracks().forEach(t => t.stop());
      if (!stream.getAudioTracks().length) { stream.getTracks().forEach(t => t.stop()); throw new Error('No audio was shared. Pick the tab playing the scanner feed and tick "Share tab audio".'); }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    }
    const tx = custom ? { ready: Promise.resolve(), run: custom } : whisper(o.model || 'tiny.en', t => status(t));
    status('Loading speech model (first time: a ~40-80 MB download, then cached)…');
    try { await tx.ready; } catch (e) { stream.getTracks().forEach(t => t.stop()); throw new Error('Speech model failed to load: ' + e.message); }
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1), mute = ctx.createGain(); mute.gain.value = 0;
    const seg = segmenter(ctx.sampleRate), queue = []; let busy = false, dropped = 0;
    const st = L.active = { stream, ctx, stop: null, label: o.label, rxInfo: o.rxInfo, heard: 0, kept: 0 };
    async function drain() {
      if (busy) return; busy = true;
      while (queue.length && L.active === st) {
        const a = queue.shift(), t = a.t, secs = a.secs;
        status('Transcribing… ' + (queue.length ? queue.length + ' waiting' : '') + (dropped ? ' · ' + dropped + ' skipped (falling behind; try tiny.en)' : ''), dropped ? 'warn' : '');
        let text = '';
        try { text = String(await tx.run(a.audio) || '').replace(/\s+/g, ' ').trim(); } catch (e) { status('Transcription error: ' + e.message, 'err'); continue; }
        if (!text || JUNK.test(text)) continue;
        st.heard++;
        const keep = KEEP.test(text), entry = { t, secs, text, keep };
        L.log.unshift(entry); L.log.length = Math.min(L.log.length, 60);
        if (keep) {
          st.kept++;
          const call = { id: 'l' + t.toString(36) + Math.random().toString(36).slice(2, 5), t, rx: o.rxInfo.id, rxInfo: o.rxInfo, channel: o.label || 'Live listen', transcript: text.slice(0, 1000), manual: true, live: true, dur: secs };
          NS.Radio.saveManual([...NS.Radio.loadManual(), call]);
        }
        o.onLine && o.onLine(entry);
      }
      busy = false; if (L.active === st) status('Listening · ' + st.heard + ' transmissions heard, ' + st.kept + ' fire-related saved');
    }
    proc.onaudioprocess = ev => {
      const segs = seg.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
      segs.forEach(s => { const audio = resample(s, ctx.sampleRate, 16000); queue.push({ audio, t: Date.now() - Math.round(s.length / ctx.sampleRate * 1000), secs: s.length / ctx.sampleRate });
        while (queue.length > 8) { queue.shift(); dropped++; } drain(); });
    };
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    st.stop = () => { proc.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop()); ctx.close().catch(() => {}); if (L.active === st) L.active = null; status('Stopped.'); o.onStop && o.onStop(); };
    stream.getAudioTracks().forEach(t => t.addEventListener('ended', () => st.stop()));
    status('Listening · waiting for a transmission');
    return st;
  };
  L.stop = () => { if (L.active) L.active.stop(); };
})();
