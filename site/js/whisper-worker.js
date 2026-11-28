/* Module worker: speech-to-text with Whisper running locally in the browser (transformers.js + ONNX Runtime Web, WASM).
   Model files come from the Hugging Face hub on first use (~40 MB tiny.en, ~80 MB base.en) and are cached by the browser.
   Messages in:  {type:'load', model}  {type:'asr', id, audio: Float32Array (16 kHz mono)}
   Messages out: {type:'progress', file, pct}  {type:'ready'}  {type:'text', id, text}  {type:'error', id?, message} */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.1/dist/transformers.min.js';
env.allowLocalModels = false;
let asr = null, loading = null;
// Fire-service vocabulary nudges Whisper toward the words dispatchers use.
const PROMPT = 'Fire dispatch radio. Engine, Truck, Battalion, Medic, Water Tender, Dozer, Hand crew, Air Attack, Tanker, Copter, vegetation fire, brush fire, smoke check, rate of spread, acres, structures threatened, evacuation, mile marker, Highway.';
self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      loading = loading || pipeline('automatic-speech-recognition', m.model || 'onnx-community/whisper-tiny.en', {
        dtype: 'q8', device: 'wasm',
        progress_callback: p => { if (p.status === 'progress') self.postMessage({ type: 'progress', file: p.file, pct: Math.round(p.progress || 0) }); }
      });
      asr = await loading; self.postMessage({ type: 'ready' });
    } else if (m.type === 'asr') {
      if (!asr) throw new Error('Model not loaded');
      let out;
      try { out = await asr(m.audio, { prompt: PROMPT }); } catch (err) { out = await asr(m.audio); } // older/newer builds may not accept a prompt
      self.postMessage({ type: 'text', id: m.id, text: String((out && out.text) || '').trim() });
    }
  } catch (err) { loading = m.type === 'load' ? null : loading; self.postMessage({ type: 'error', id: m.id, message: err && err.message || String(err) }); }
};
