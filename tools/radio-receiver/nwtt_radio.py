#!/usr/bin/env python3
"""NWTT radio receiver uploader.

Watches the folder where rtl_airband (conventional VHF/UHF channels) or trunk-recorder (trunked systems) writes one audio
file per transmission, transcribes each call on this machine with faster-whisper (free), and sends the text to the
Graphics Studio cloud (Supabase RPC gs_radio_ingest) for the New Starts tab. Audio never leaves this machine.

By default only calls that mention fire / smoke / evacuation / hazmat-type words are uploaded (FILTER=fire), so routine
medical and police traffic is not stored. Set FILTER=all to upload every transcript.

Config (environment, e.g. /etc/nwtt-radio.env):
  SUPABASE_URL, SUPABASE_ANON_KEY, RECEIVER_TOKEN   from Studio: New Starts -> Radio receivers -> Register receiver
  WATCH_DIR            folder with recordings (default /home/pi/radio/calls)
  WHISPER_MODEL        faster-whisper model: tiny.en | base.en (default) | small.en
  TRANSCRIBE           local (default) | groq | openai   (groq/openai need TRANSCRIBE_API_KEY; a few cents per audio hour)
  FILTER               fire (default) | all
  MIN_SECONDS          skip shorter calls (default 1.2)
  DELETE_AFTER_DAYS    delete processed audio older than this (default 7; 0 = keep)
  STATE_FILE           default ~/.nwtt-radio-state.json
"""
import json, os, re, sys, time, uuid, wave, subprocess, urllib.request, urllib.error
from datetime import datetime, timezone
from pathlib import Path

ENV = os.environ.get
URL, ANON, TOKEN = (ENV('SUPABASE_URL') or '').rstrip('/'), ENV('SUPABASE_ANON_KEY') or '', ENV('RECEIVER_TOKEN') or ''
WATCH = Path(ENV('WATCH_DIR', '/home/pi/radio/calls'))
MODEL = ENV('WHISPER_MODEL', 'base.en')
MODE = ENV('TRANSCRIBE', 'local').lower()
API_KEY = ENV('TRANSCRIBE_API_KEY', '')
FILTER = ENV('FILTER', 'fire').lower()
MIN_S = float(ENV('MIN_SECONDS', '1.2'))
DELETE_DAYS = float(ENV('DELETE_AFTER_DAYS', '7'))
STATE = Path(ENV('STATE_FILE', str(Path.home() / '.nwtt-radio-state.json')))
AUDIO = {'.wav', '.mp3', '.m4a', '.ogg', '.flac'}
# Vocabulary hint for Whisper: improves spelling of fire-service terms.
PROMPT = ('Fire dispatch radio. Engine, Truck, Battalion, Medic, Water Tender, Dozer, Hand crew, Air Attack, Tanker, Copter, '
          'vegetation fire, brush fire, smoke check, rate of spread, acres, structures threatened, evacuation, mile marker, Highway.')
KEEP = re.compile(r'fire|smoke|burn|flame|acre|tanker|air ?attack|copter|helicopter|dozer|hand ?crew|evacuat|shelter in place|'
                  r'closure|hazmat|haz mat|gas leak|spill|rate of spread|spot fire|structure|wildland|vegetation|brush|grass', re.I)
if not (URL.startswith('https://') and ANON and re.fullmatch(r'nwttrx_[0-9a-f]{64}', TOKEN)):
    sys.exit('Set SUPABASE_URL (https://…), SUPABASE_ANON_KEY and RECEIVER_TOKEN (nwttrx_…) — see the setup guide.')
if MODE in ('groq', 'openai') and not API_KEY:
    sys.exit('TRANSCRIBE=%s needs TRANSCRIBE_API_KEY.' % MODE)

def log(*a): print(datetime.now().strftime('%H:%M:%S'), *a, flush=True)

def load_state():
    try: return json.loads(STATE.read_text())
    except Exception: return {'done': {}, 'queue': []}
def save_state(s):
    # keep the "done" index bounded (2 days of file names)
    cut = time.time() - 2 * 86400
    s['done'] = {k: v for k, v in s['done'].items() if v > cut}
    tmp = STATE.with_suffix('.tmp'); tmp.write_text(json.dumps(s)); tmp.replace(STATE)

def duration(p):
    if p.suffix == '.wav':
        try:
            with wave.open(str(p)) as w: return w.getnframes() / float(w.getframerate())
        except Exception: pass
    try:
        out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(p)], capture_output=True, text=True, timeout=20)
        return float(out.stdout.strip())
    except Exception: return None

DATE_RE = re.compile(r'(\d{8})[_-](\d{6})')
def metadata(p):
    """trunk-recorder writes <call>.json next to the audio; rtl_airband encodes <label>_YYYYMMDD_HHMMSS in the file name."""
    meta = {'channel': '', 'talkgroup': '', 'freq_hz': None, 'received_at': None}
    side = p.with_suffix('.json')
    if side.exists():
        try:
            j = json.loads(side.read_text())
            meta['talkgroup'] = str(j.get('talkgroup', '') or '')
            meta['channel'] = j.get('talkgroup_tag') or j.get('talkgroup_description') or meta['talkgroup']
            meta['freq_hz'] = int(j['freq']) if j.get('freq') else None
            if j.get('start_time'): meta['received_at'] = datetime.fromtimestamp(int(j['start_time']), timezone.utc).isoformat()
        except Exception as e: log('bad sidecar', side.name, e)
    m = DATE_RE.search(p.stem)
    if not meta['received_at'] and m:
        # rtl_airband uses UTC in file names unless configured otherwise
        meta['received_at'] = datetime.strptime(m.group(1) + m.group(2), '%Y%m%d%H%M%S').replace(tzinfo=timezone.utc).isoformat()
    if not meta['channel']:
        meta['channel'] = (p.stem[:m.start()].strip('_- ') if m else '') or p.parent.name
    if not meta['received_at']:
        meta['received_at'] = datetime.fromtimestamp(p.stat().st_mtime, timezone.utc).isoformat()
    meta['channel'] = meta['channel'].replace('_', ' ')[:80]
    return meta

_model = None
def transcribe(p):
    global _model
    if MODE == 'local':
        if _model is None:
            from faster_whisper import WhisperModel
            log('loading Whisper model', MODEL, '(first run downloads it)')
            _model = WhisperModel(MODEL, device='cpu', compute_type='int8')
        segs, _ = _model.transcribe(str(p), language='en', beam_size=1, vad_filter=True, initial_prompt=PROMPT, condition_on_previous_text=False)
        return ' '.join(s.text.strip() for s in segs).strip()
    url, model = (('https://api.groq.com/openai/v1/audio/transcriptions', 'whisper-large-v3-turbo') if MODE == 'groq'
                  else ('https://api.openai.com/v1/audio/transcriptions', 'whisper-1'))
    b = uuid.uuid4().hex; body = b''
    for k, v in (('model', model), ('language', 'en'), ('prompt', PROMPT), ('response_format', 'json')):
        body += ('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (b, k, v)).encode()
    body += ('--%s\r\nContent-Disposition: form-data; name="file"; filename="%s"\r\nContent-Type: application/octet-stream\r\n\r\n' % (b, p.name)).encode() + p.read_bytes() + ('\r\n--%s--\r\n' % b).encode()
    req = urllib.request.Request(url, data=body, headers={'Authorization': 'Bearer ' + API_KEY, 'Content-Type': 'multipart/form-data; boundary=' + b})
    with urllib.request.urlopen(req, timeout=120) as r: return (json.loads(r.read()).get('text') or '').strip()

def upload(calls):
    req = urllib.request.Request(URL + '/rest/v1/rpc/gs_radio_ingest', data=json.dumps({'p_token': TOKEN, 'p_calls': calls}).encode(),
                                 headers={'apikey': ANON, 'Authorization': 'Bearer ' + ANON, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r: return json.loads(r.read() or b'0')

# Whisper hallucinates stock phrases on noise/silence; drop them.
JUNK = re.compile(r"^(thank you\.?|thanks for watching!?|you|\.+|bye\.?|\[.*\]|\(.*\))$", re.I)

def main():
    st = load_state(); last_clean = 0
    log('watching', WATCH, '| transcribe:', MODE, MODEL if MODE == 'local' else '', '| filter:', FILTER)
    while True:
        now = time.time()
        for p in sorted(WATCH.rglob('*')):
            if p.suffix.lower() not in AUDIO or str(p) in st['done']: continue
            try: age = now - p.stat().st_mtime
            except FileNotFoundError: continue
            if age < 5: continue                       # still being written
            st['done'][str(p)] = now
            d = duration(p)
            if d is not None and d < MIN_S: continue
            try: text = transcribe(p)
            except Exception as e: log('transcribe failed', p.name, e); continue
            text = re.sub(r'\s+', ' ', text).strip()
            if not text or JUNK.match(text): continue
            if FILTER != 'all' and not KEEP.search(text): continue
            meta = metadata(p); meta.update({'transcript': text[:4000], 'duration_s': round(d, 1) if d else None})
            st['queue'].append(meta); log('call', meta['channel'], '|', text[:120])
        while st['queue']:
            batch = st['queue'][:50]
            try: n = upload(batch); st['queue'] = st['queue'][50:]; log('uploaded', n)
            except urllib.error.HTTPError as e:
                msg = e.read().decode(errors='replace')[:300]; log('upload refused', e.code, msg)
                if e.code in (400, 401, 403) and 'rate_limited' not in msg: st['queue'] = st['queue'][50:]   # bad batch or revoked token: don't retry forever
                break
            except Exception as e: log('upload failed, will retry', e); break
        st['queue'] = st['queue'][-2000:]
        save_state(st)
        if DELETE_DAYS > 0 and now - last_clean > 3600:
            last_clean = now
            for p in WATCH.rglob('*'):
                try:
                    if p.is_file() and (p.suffix.lower() in AUDIO or p.suffix == '.json') and now - p.stat().st_mtime > DELETE_DAYS * 86400: p.unlink()
                except Exception: pass
        time.sleep(2)

if __name__ == '__main__':
    try: main()
    except KeyboardInterrupt: pass
