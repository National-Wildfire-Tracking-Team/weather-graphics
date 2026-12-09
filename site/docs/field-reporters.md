# Field reporters (phone → relay → OBS)

A reporter in the field streams from a phone with **Larix Broadcaster**. The video goes to the **NWTT relay** (`relay.nationalwildfiretrackingteam.org`). From there:

- **Producers** watch every reporter live in the graphics console's **Field reporters** panel (about a second behind). This is a preview only and is never on air.
- **OBS** pulls the reporter's feed from the relay over SRT, and the broadcaster or the Producer Deck puts it on air.

| Step | Who | Where |
|---|---|---|
| 1. Relay and reporter list | Administrator | Graphics console → Field reporters → **Relay settings…** |
| 2. Phone set up once | Administrator + reporter | **Phone setup…** QR code → Larix Broadcaster on the phone |
| 3. Go live from the field | Reporter | Larix → record button |
| 4. Check the shot | Producer | Graphics console → **Field reporters** panel |
| 5. Reporter feed in OBS | Broadcaster | Scene designer **Reporter / SRT feed**, or OBS **Media Source** |
| 6. Put the reporter on air | Producer | Producer Deck → OBS panel → **07 — Correspondent** |

## 1. One-time setup (administrator)
The relay runs on NWTT's own server (MediaMTX on AWS Lightsail, set up from the Sentinel repo's `infra/aws`, stack `SentinelSrtRelay`). Each reporter has a short **stream name** (for example `kyle-field`: letters, numbers and dashes). There are two kinds of login:

- **Reporter logins (publish):** one per reporter. The login name is the reporter's stream name, and it can send video only to that stream. Give each reporter only their own.
- **Read logins:** watch video, never send it. `obs` is for OBS computers and `preview` is for Graphics Studio's producer tiles. They're safe in OBS feed addresses and team scene layouts.

Phones and OBS also need the relay's **SRT passphrase**, which encrypts the video. It's the same for everyone.

**Adding or removing a reporter on the relay** (whoever looks after the relay; needs AWS access, and the relay restarts for a few minutes, so do it off air). In Sentinel `infra/aws`:
1. `npm run srt -- add-reporter <stream-name> --label "Name"` prints that reporter's password **once**: send it to them privately. (`reset <name>` gives a new password, `remove <name>` takes the login away, `list` shows them all.)
2. Commit `srt-relay/credentials.json` (it holds only scrambled hashes, never passwords).
3. `npx cdk deploy SentinelSrtRelay -c sentinel:srtRelay=enabled -c sentinel:srtPassphrase=<passphrase>` (always the same passphrase, or every phone and OBS has to be changed).

In Graphics Studio, an administrator opens any session's graphics console (**Live Map** tab → a session → **Graphics**) → **Field reporters** → **Relay settings…** and enters:
- **Relay address**: `https://relay.nationalwildfiretrackingteam.org`
- **Read user**: `preview`, and its **password**
- **Reporters**: one per line, `stream-name | Name shown to producers` (for example `kyle-field | Kyle (Northern CA)`)

Signed-in team members then see the tiles. To change settings later, leave the password empty to keep the current one. A reporter must be listed both here and on the relay (above).

## 2. Reporter: set up Larix Broadcaster once
**Easiest (one scan):** an administrator opens **Field reporters → Phone setup…**, picks the reporter, types the reporter's password and the SRT passphrase, and clicks **Make QR code**. Send the QR code (or **Copy link**) to the reporter privately. On the phone: install **Larix Broadcaster**, scan the QR code with the camera (or open the link on the phone) and tap **Import**. Done: skip to step 3. Nothing typed into Phone setup is saved.

**By hand** (if the QR code doesn't work):
1. Install **Larix Broadcaster** (free, iOS and Android).
2. **Settings → Connections → New connection**:
   - **Name**: `NWTT`
   - **URL**: `srt://relay.nationalwildfiretrackingteam.org:8890`
   - **Mode**: Caller
   - **streamid**: `publish:<stream-name>:<stream-name>:<your password>` (your stream name twice, for example `publish:kyle-field:kyle-field:…`)
   - **Passphrase**: the relay's SRT passphrase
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

`srt://relay.nationalwildfiretrackingteam.org:8890?streamid=read:<stream-name>:obs:<obs password>&passphrase=<SRT passphrase>&latency=2000000&mode=caller`

`latency` here is in microseconds (2000000 = 2 s); match the reporter's setting.

**Directly in OBS:** **+ → Media Source** → untick *Local File* → paste the address into **Input** → *Input Format* `mpegts` → tick **Restart playback when source becomes active**.

The address contains the `obs` password and the passphrase. It is stored in the scene layout, which the team can see, so use the `obs` read login only (never a reporter's).

## 6. Put the reporter on air
- Producer Deck → **OBS** panel → **07 — Correspondent** (in Studio Mode: pick it, then **TAKE**).
- Name the reporter with the **Reporter ID banner** lower third (scene designer **Lower third**, or the graphics console).
- When they're done, go back to the map or host scene before the reporter stops streaming. When the feed ends, OBS shows black.

## Troubleshooting
- **Every tile says "relay unreachable":** the relay only accepts browsers from one site address, so the deployed site sends the panel's relay requests through its own `/proxy/relay` address (any of the site's domains works). If it still happens, a VPN, firewall or ad blocker may be blocking `relay.nationalwildfiretrackingteam.org`.
- **Larix says "connection failed" straight away:** wrong streamid (stream name or password) or wrong passphrase, or the reporter hasn't been added on the relay yet.
- **The tile stays "offline" while the reporter is live:** the stream name in Larix doesn't match Relay settings.
- **OBS is black but the tile is LIVE:** check the address (stream name, `obs` password, passphrase, port). Right-click the source → **Restart**.
- **Video freezes or breaks up:** raise the latency (3000 ms) on both ends, or lower the phone's resolution or bitrate.
- **Sound but no picture (or the reverse):** in Larix, check that the camera and microphone permissions are on.
