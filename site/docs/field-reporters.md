# Field reporters (phone → relay → OBS)

A reporter in the field streams from a phone with **Larix Broadcaster**. The video goes to the **NWTT relay** (`relay.nationalwildfiretrackingteam.org`). From there:

- **Producers** watch every reporter live in the graphics console's **Field reporters** panel (about a second behind). This is a preview only and is never on air.
- **OBS** pulls the reporter's feed from the relay over SRT, and the broadcaster or the Producer Deck puts it on air.

| Step | Who | Where |
|---|---|---|
| 1. Relay and reporter list | Administrator | Graphics console → Field reporters → **Relay settings…** |
| 2. Phone set up once | Reporter | Larix Broadcaster on the phone |
| 3. Go live from the field | Reporter | Larix → record button |
| 4. Check the shot | Producer | Graphics console → **Field reporters** panel |
| 5. Reporter feed in OBS | Broadcaster | Scene designer **Reporter / SRT feed**, or OBS **Media Source** |
| 6. Put the reporter on air | Producer | Producer Deck → OBS panel → **07 — Correspondent** |

## 1. One-time setup (administrator)
The relay runs on NWTT's own server (MediaMTX). Each reporter has a short **stream name** (for example `kyle-field`, letters, numbers and dashes). The relay has two logins:

- **publish**: reporters' phones use it to send video. Give it only to reporters.
- **read**: OBS and Graphics Studio's producer tiles use it to watch video. It can't send anything, so it's safe in OBS feed addresses and team scene layouts.

They're kept apart so that someone who sees the read login (in an OBS address, for example) can't stream into a reporter's slot. Whoever runs the relay server has both logins (in its `mediamtx.yml`, under `authInternalUsers`).

In Graphics Studio, an administrator opens any session's graphics console (**Live Map** tab → a session → **Graphics**) → **Field reporters** → **Relay settings…** and enters:
- **Relay address**: `https://relay.nationalwildfiretrackingteam.org`
- **Read login**: the relay's read user name and password (the password must be 16 characters or more)
- **Reporters**: one per line, `stream-name | Name shown to producers` (for example `kyle-field | Kyle (Northern CA)`)

Signed-in team members then see the tiles. To change settings later, leave the password empty to keep the current one.

## 2. Reporter: set up Larix Broadcaster once
1. Install **Larix Broadcaster** (free, iOS and Android).
2. **Settings → Connections → New connection**:
   - **Name**: `NWTT`
   - **URL**: `srt://relay.nationalwildfiretrackingteam.org:8890`
   - **Mode**: Caller
   - **streamid**: `publish:<stream-name>:<publish user>:<publish password>`
   - **Latency**: `2000` ms on cellular (`1000` on good Wi-Fi)
3. **Settings → Video**: 1920×1080 (or 1280×720 on weak signal), 30 fps, bitrate **4–6 Mbps** with **Adaptive bitrate** on. **Audio**: AAC, 128 kbps.
4. Turn the connection on (tick it) in **Connections**.

`8890` is the relay's SRT port as normally set up. If the administrator gives you a different port, use that one.

## 3. Reporter: go live
1. Hold the phone sideways (landscape) and press the red button.
2. Larix shows the upload speed. The producer sees your tile turn **LIVE** within a few seconds.
3. Stay on air until the producer says you're clear, then stop.

## 4. Producer: check the shot
Graphics console → **Field reporters** panel, one tile per reporter:

| Tile says | Meaning |
|---|---|
| **LIVE** | Streaming. Resolution, frame rate and bitrate are shown under the video |
| **LIVE · weak signal** | Under 300 kbps: expect blocky video. Ask the reporter to move or switch to 720p |
| **offline** | The reporter isn't streaming. The tile retries by itself every few seconds |
| **login refused** | The read login in Relay settings is wrong |
| **relay unreachable** | The relay server isn't answering. Tell the administrator |

**Unmute** lets you listen on your own computer only. The panel is never on air.

## 5. Broadcaster: the reporter feed in OBS
**Easiest:** use the **OBS Scene Designer**. Add **Reporter / SRT feed**, set its address, put it in the **07 — Correspondent** scene and **Send to OBS**.

The feed address (OBS reads, it does not publish):

`srt://relay.nationalwildfiretrackingteam.org:8890?streamid=read:<stream-name>:<read user>:<read password>&latency=2000000`

`latency` here is in microseconds (2000000 = 2 s); match the reporter's setting.

**Directly in OBS:** **+ → Media Source** → untick *Local File* → paste the address into **Input** → leave *Input Format* empty → tick **Restart playback when source becomes active**.

The read address contains a password. It is stored in the scene layout, which the team can see, so use the read login only (never the publish one).

## 6. Put the reporter on air
- Producer Deck → **OBS** panel → **07 — Correspondent** (in Studio Mode: pick it, then **TAKE**).
- Name the reporter with the **Reporter ID banner** lower third (scene designer **Lower third**, or the graphics console).
- When they're done, go back to the map or host scene before the reporter stops streaming. When the feed ends, OBS shows black.

## Troubleshooting
- **Every tile says "relay unreachable":** the relay only accepts browsers from one site address, so the deployed site sends the panel's relay requests through its own `/proxy/relay` address (any of the site's domains works). If it still happens, a VPN, firewall or ad blocker may be blocking `relay.nationalwildfiretrackingteam.org`.
- **The tile stays "offline" while the reporter is live:** the stream name in Larix doesn't match Relay settings, or the publish login is wrong.
- **OBS is black but the tile is LIVE:** check the read address (stream name, read login, port). Right-click the source → **Restart**.
- **Video freezes or breaks up:** raise the latency (3000 ms) on both ends, or lower the phone's resolution or bitrate.
- **Sound but no picture (or the reverse):** in Larix, check that the camera and microphone permissions are on.
