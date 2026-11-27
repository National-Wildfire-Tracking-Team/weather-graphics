# Radio scanner setup (New Starts desk)

The **New Starts** tab puts possible incidents on one map from two feeds:

- **Radio traffic** from NWTT-owned scanners. Each call is transcribed on the receiver, sent to the shared cloud as text, then classified by keywords (wildfire / smoke check, evacuation, structure, hazmat, vehicle fire). Spoken addresses, intersections, highways and landmarks are geocoded near the receiver.
- **Satellite heat** from NASA FIRMS (VIIRS) and NOAA GOES (HMS), checked against NIFC and CAL FIRE incidents.

Everything on the desk is **unverified** until an agency confirms it. Click any item to open its reporter kit: dispatch center and phone, radio links, cameras, NWS office and alerts, and social searches.

## What it costs

| Item | Cost |
|---|---|
| Raspberry Pi 5 (4 GB or more) + power supply + microSD | about $90 once |
| RTL-SDR Blog V4 dongle + antenna | about $40 once |
| Transcription with faster-whisper on the Pi | free |
| Storage (Graphics Studio Supabase project, text only, 14-day retention) | free tier |
| Optional: hosted Whisper (Groq/OpenAI) for busy channels | a few cents per hour of audio |

These prices are approximate. Check current prices before buying.

One dongle covers channels within about 2 MHz of each other. Add a second dongle for channels further apart.

## 1. Register the receiver (administrator)

1. New Starts → **Radio receivers (administrators)** → enter a name, the area, the coverage center (lat, lon) and a radius in km → **Register receiver**.
2. Copy the three lines it shows into `/etc/nwtt-radio.env` on the Pi. **The token is shown only once.** If it is lost, revoke the receiver and register a new one.

The radio desk needs the cloud migration `20261127230000_radio_calls.sql` applied to the Graphics Studio Supabase project.

## 2. Set up the Pi

Raspberry Pi OS (64-bit):

```bash
sudo apt update && sudo apt install -y git ffmpeg python3-venv rtl-sdr
```

```bash
mkdir -p ~/nwtt-radio ~/radio/calls && cd ~/nwtt-radio
```

Copy `nwtt_radio.py`, `requirements.txt` and `nwtt-radio.service` from the repository folder `tools/radio-receiver/` into `~/nwtt-radio`.

```bash
python3 -m venv venv && venv/bin/pip install -r requirements.txt
```

## 3. Record calls

- **Conventional channels** (most county fire dispatch and wildland nets): install [RTLSDR-Airband](https://github.com/rtl-airband/RTLSDR-Airband). Start from `tools/radio-receiver/rtl_airband.conf.example` and put in **your** frequencies. With `split_on_transmission`, each transmission becomes its own file in `~/radio/calls`.
- **Trunked systems** (P25 county systems): use [trunk-recorder](https://github.com/robotastic/trunk-recorder) with `captureDir` set to `~/radio/calls`. The uploader reads its per-call `.json` files for talkgroup and frequency.

Only use frequencies from a published plan: the agency's communications plan or ICS-205, RadioReference, or the federal initial-attack zone shown in the reporter kit. Encrypted talkgroups cannot be recorded and must not be attempted.

## 4. Start the uploader

```bash
sudo cp nwtt-radio.service /etc/systemd/system/ && sudo systemctl enable --now nwtt-radio
```

```bash
journalctl -u nwtt-radio -f
```

Each call shows up in the log, and within seconds on the desk. Settings, all in `/etc/nwtt-radio.env`:

- `WHISPER_MODEL`: `tiny.en` (fastest), `base.en` (default) or `small.en` (most accurate, slower)
- `FILTER=fire` (default): uploads only calls that mention fire, smoke, burn, evacuation, hazmat and similar words. `FILTER=all` uploads everything.
- `TRANSCRIBE=groq` or `openai` with `TRANSCRIBE_API_KEY`: use if the Pi falls behind on a busy channel.
- `DELETE_AFTER_DAYS`: how long audio is kept on the Pi (default 7 days)

## No receiver yet?

Reporters listening to a scanner or a Broadcastify feed can use **Paste scanner notes** in the Radio traffic panel:

1. Enter the area.
2. Paste one call per line, optionally starting with a time, for example: `14:32 Engine 31 respond vegetation fire 4500 Pine Canyon Road`.

The notes are classified and mapped the same way as receiver calls, but stay in that browser only.

## Rules for reporters

- Transcripts are machine-made. Unit numbers, street names and acreage can be wrong. Always show the original wording, and confirm with the agency or dispatch center before reporting.
- Never put names, medical details or addresses of private individuals heard on the radio on air or social media.
- Receiving unencrypted public-safety radio is generally legal in the U.S., but some states restrict scanners in vehicles or using intercepted traffic in a crime. Check your state's law.
