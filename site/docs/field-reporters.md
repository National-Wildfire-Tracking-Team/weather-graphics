# Field reporters (phone → relay → OBS)

A reporter in the field streams from a phone with **Larix Broadcaster**. The video goes to the **NWTT relay** (`relay.nationalwildfiretrackingteam.org`). From there:

- **Producers** watch every reporter live in the graphics console's **Field reporters** panel (about a second behind). This is a preview only and is never on air.
- **OBS** pulls the reporter's feed from the relay over SRT, and the broadcaster or the Producer Deck puts it on air.

| Step | Who | Where |
|---|---|---|
| 1. Relay settings (once) | Administrator | Graphics console → Field reporters → **Relay settings…** |
| 2. Reporter joins and sets up Larix | Reporter, then Producer | Join link on the phone → **Reporters…** → **Approve** → **Set up Larix** |
| 3. Go live from the field | Reporter | Larix → record button |
| 4. Check the shot | Producer | Graphics console → **Field reporters** panel |
| 5. Reporter feed in OBS | Broadcaster | Scene designer **Reporter / SRT feed**, or OBS **Media Source** |
| 6. Put the reporter on air | Producer | Producer Deck → OBS panel → **07 — Correspondent** |

## 1. One-time setup (administrator)
The relay runs on NWTT's own server (MediaMTX). It asks Graphics Studio about every phone and OBS that connects (the `relay-auth` function), so reporters are added and removed in Graphics Studio, never on the server. There are three kinds of login:

- **reporter keys**: one per reporter, made by their own phone when they join (step 2); only approved reporters can stream, and only to their own stream name;
- **read**: OBS uses it to take video (`obs`; whoever runs the relay has it);
- **preview**: Graphics Studio uses it to show producers the live tiles.

An administrator opens any session's graphics console (**Live Map** tab → a session → **Graphics**) → **Field reporters** → **Relay settings…** and enters:
- **Relay address**: `https://relay.nationalwildfiretrackingteam.org`
- **Preview login**: user name and password (16 characters or more)
- **SRT address**: `relay.nationalwildfiretrackingteam.org`, port `8890`
- **SRT passphrase**: the relay's encryption passphrase (whoever runs the relay has it). Approved reporters' phones receive it to fill in Larix; it is never shown to anyone else.

To change settings later, leave a password empty to keep the current one.

## 2. Reporter joins (no account needed)
**Producer:** graphics console → **Field reporters** → **Reporters…**. Copy the **join link** (or show its QR code) and send it to the reporter.

**Reporter**, on the phone that will stream:
1. Open the join link, type your name (and a phone number or email so the producer knows it's you), tap **Ask to join**. The page says *Waiting for approval*; leave it open or come back to it later on the same phone.
2. The producer sees you in **Reporters…** marked *waiting* and taps **Approve**.
3. Your page turns to *You're approved*. Install **Larix Broadcaster** (free, iOS and Android) if you haven't, then tap **Set up Larix**: Larix opens and asks to add the "NWTT …" connection with everything filled in. Accept it.
4. In Larix **Settings → Video**: 1920×1080 (or 1280×720 on weak signal), 30 fps, bitrate **4–6 Mbps** with **Adaptive bitrate** on. **Audio**: AAC, 128 kbps.

If **Set up Larix** doesn't open Larix, use *Other ways* on the same page: if the page is open on a different device, scan its QR code with the streaming phone's camera; or type the URL, streamid and passphrase it shows into a new connection (Mode: Caller, Latency 2000 ms on cellular).

Your stream key lives only on the device where you joined (and in the Larix connection it set up). A new phone means joining again (**Start over**) and a new approval.

**Producer, later:** in **Reporters…** you can **Rename** a reporter (the name on their tile), **Turn off** a key at once (lost phone, someone who left: they can no longer go live), **Close sign-ups** (the link then says closed) or make a **New link** (the old one stops working; approved reporters keep streaming). Reporters who were on the relay before sign-up existed (such as `kyle-field`) are listed too and keep their existing Larix setup.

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
| **login refused** | The preview login in Relay settings is wrong |
| **relay unreachable** | The relay server isn't answering. Tell the administrator |

**Unmute** lets you listen on your own computer only. The panel is never on air.

## 5. Broadcaster: the reporter feed in OBS
**Easiest: let the OBS bridge add them.** Every time the OBS bridge dock connects (and about once a minute while it runs), it checks the session's approved reporters against the sources in OBS. If someone is missing, the dock shows **Field reporter sources: N missing** with their names and the scene they'd go in. Press **Add to OBS** and the bridge adds one hidden Media Source per reporter, named `Reporter · <name>`, with the relay address already filled in and sized to the whole canvas. **Not now** hides the card until the list changes.
- The scene: one that already has reporter sources, else one named like *Correspondent* / *Field reporter*, else a new **NWTT Field Reporters** scene. Nothing else in OBS is changed or removed.
- The read login in those addresses belongs to **this OBS computer's link**: it's made for it the first time you add a reporter, stays only in OBS and that computer's dock, and stops working when the link is revoked. If the dock has lost its copy (other browser, cleared data), the bridge makes a new password and updates the `Reporter · …` sources it made earlier.
- If the relay's address or passphrase changes, the dock shows **N field reporter sources need updating** and **Update in OBS** points the `Reporter · …` sources it made at the new address. Sources you made yourself are never changed.
- The relay's SRT address and passphrase must be set first (administrator, step 1). Until then the card says so instead of offering to add sources.

**Or with the OBS Scene Designer.** Add **Reporter / SRT feed**, set its address, put it in the **07 — Correspondent** scene and **Send to OBS**.

The feed address (OBS reads, it does not publish):

`srt://relay.nationalwildfiretrackingteam.org:8890?streamid=read:<stream-name>:<read user>:<read password>&passphrase=<relay passphrase>&latency=2000000`

The relay refuses to send video without its **passphrase** (the same one phones use, from Relay settings), so OBS shows black if it's missing.

`latency` here is in microseconds (2000000 = 2 s); match the reporter's setting.

**Directly in OBS:** **+ → Media Source** → untick *Local File* → paste the address into **Input** → leave *Input Format* empty → tick **Restart playback when source becomes active**.

The read address contains a password. It is stored in the scene layout, which the team can see, so use the read login only (never the publish one).

## 6. Put the reporter on air
- **Producer Deck → Field reporters → Put on air** under the reporter's tile. The Deck shows that reporter's own source in OBS, hides the other reporters' sources in the same scene and switches OBS to that scene. In Studio Mode it goes to OBS Preview (the button says **Put in OBS preview**); press **TAKE**. You need session control and a connected OBS bridge. If the reporter isn't streaming, the Deck asks first.
  - **One OBS source per reporter**, named after them, e.g. `Reporter · Jane Doe` or `Reporter · jane-doe` (display name or stream name). The Deck finds it by name. To use a different source, press **OBS source…** on the tile (saved in that browser only).
- Or switch scenes yourself: Producer Deck → **OBS** panel → **07 — Correspondent** (in Studio Mode: pick it, then **TAKE**).
- Name the reporter with the **Reporter ID banner** lower third (scene designer **Lower third**, or the graphics console).
- When they're done, go back to the map or host scene before the reporter stops streaming. When the feed ends, OBS shows black.

## Troubleshooting
- **The tile stays "offline" while the reporter is live:** the stream name in Larix doesn't match Relay settings, or the publish login is wrong.
- **OBS is black but the tile is LIVE:** check the read address (stream name, read login, port). Right-click the source → **Restart**.
- **Video freezes or breaks up:** raise the latency (3000 ms) on both ends, or lower the phone's resolution or bitrate.
- **Sound but no picture (or the reverse):** in Larix, check that the camera and microphone permissions are on.
