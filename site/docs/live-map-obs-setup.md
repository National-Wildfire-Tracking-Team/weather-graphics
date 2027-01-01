# Live Map → OBS: Setup Workflow

A step-by-step checklist for getting the NWTT **Live Map** onto the stream in OBS, from first-time setup to the end of the broadcast. Each step says who does it. For what every button does, see [Live Map and Producer Deck](live-map.md); for OBS itself (install, canvas, Restream), see the [OBS Setup Guide](obs-setup-guide.md).

**Who's who in this guide**

| Role | Does |
|---|---|
| **Admin** | Gives people their roles (once). |
| **Producer** | Creates the session, runs the map (Studio or Producer Deck), creates the OBS URL. |
| **Broadcaster** | Runs OBS on the streaming computer. Needs no Graphics Studio account for the map output itself. |

One person can do several roles. A producer can also create the OBS URL on the broadcaster's behalf, or a Broadcaster assigned to the session can create their own.

> The OBS URL works like a password: anyone with it sees the live map. Send it privately (direct message, not a public channel), never put it in a graphic or a screenshot, and revoke it when the broadcast is over.

## Phase 1: One-time setup

Do this once per person and once per OBS computer.

### 1.1 Accounts and roles (Admin)

- [ ] Each producer and map operator has a Graphics Studio account and has signed in once.
- [ ] In **Team and permissions**, give each person their role: **Producer**, **Map Operator** or **Broadcaster**.

### 1.2 OBS computer (Broadcaster)

- [ ] OBS Studio installed, canvas **1920×1080**, **30 FPS** (OBS Setup Guide, sections 1–2).
- [ ] **Settings → Advanced → Browser Source Hardware Acceleration** is **on**, then restart OBS. The map is drawn with WebGL and will be blank or very slow without it.
- [ ] The computer has a wired or stable connection. The map output loads its radar, warnings and other data straight from the public sources (NOAA/AWS, api.weather.gov, NIFC, Mapbox), so a network that blocks those shows **UNAVAILABLE** labels.

### 1.3 OBS scenes (Broadcaster)

Add one Browser Source for the map and reuse it in every scene that shows the map:

- [ ] In the first map scene (for example **05 — Full-Screen Map**): **Sources → + → Browser → Create new**, name it **NWTT Live Map**. The URL comes in step 2.3. For now set **Width 1920**, **Height 1080**.
- [ ] In other map scenes (**03 — Severe Weather**, **06 — Host + Map**, …): **Sources → + → Browser → Add Existing** → `NWTT Live Map`. One shared source means one map loading, not one per scene, and every scene shows the same frame.
- [ ] Order sources bottom → top:
  1. `NWTT Live Map` (bottom, full frame)
  2. Host camera picture-in-picture (scene 06 only)
  3. `NWTT Live Graphics` Browser Source (straps, lower thirds; see [Live Graphics in OBS](live-browser-source.md))
  4. Any Image overlays (LIVE bug, source line)

## Phase 2: Before each broadcast

Allow **30 minutes** the first time, 10 minutes after that.

### 2.1 Create the session (Producer)

- [ ] Graphics Studio → **Live Map** tab → create a session (title, type, incident if any). You control it.
- [ ] **Session, people and control**: assign the other producers / map operators, and the broadcaster if they will create their own OBS URL.

### 2.2 Prepare the opening shot (Producer)

- [ ] In the yellow **PREVIEW — NOT ON AIR** map: pick the region or a preset, radar product/station, layers, basemap and overlays.
- [ ] Keep **attribution** on (the Mapbox logo and data credits are required).
- [ ] **Take Live** once so the output has something other than "Standing by" to show while you check it.

### 2.3 Create the OBS URL (Producer or Broadcaster)

- [ ] In the Studio: **OBS map outputs** → label it after the computer (for example `Studio B OBS`) → **Create OBS URL**.
- [ ] **Copy OBS URL**. It is shown **once**. If you lose it, use **Regenerate** (the old URL stops working).
- [ ] Send it privately to the broadcaster.

The URL looks like `https://<studio address>/broadcast/live-map/<session>#t=<token>`. One URL per OBS computer, so each one shows up separately in the health list and can be revoked on its own.

### 2.4 Load it in OBS (Broadcaster)

- [ ] Double-click `NWTT Live Map` → paste the URL into **URL**.
- [ ] **Width 1920**, **Height 1080** (or 3840 × 2160 on a 4K canvas; other sizes scale and frame the same area).
- [ ] **Shutdown source when not visible**: **off**. **Refresh browser when scene becomes active**: **off**. (Both would reload the map, and the radar loop, every time you cut to the scene.)
- [ ] Leave **Custom CSS** as it is. Click **OK**.
- [ ] Within a few seconds the source shows the live map. (Before anything has been taken live it shows **NWTT LIVE MAP · STANDING BY**.)

### 2.5 Confirm the link (Producer + Broadcaster)

- [ ] In the Studio, the output shows **connected**. (**not connected** = OBS hasn't loaded the URL; **unstable** = network trouble on the OBS computer.)
- [ ] The red **ON AIR** monitor in the Studio matches what OBS shows.
- [ ] Change the preview (for example switch region) without taking it live: OBS must **not** change.
- [ ] **Take Live**: OBS changes within about a second.
- [ ] The radar loop moves in OBS and the clock/frame time matches the Studio's.

### 2.6 Producer Deck (optional, Producer)

- [ ] **Deck** in the Studio header (or **More → Copy Deck URL** for a tablet / second screen) and sign in.
- [ ] Pick a profile (**Severe Weather**, **Wildfire**, **Hurricane**, **Winter Weather**, **General Disaster Coverage**).
- [ ] Stay in **Preview** mode until you mean to change air; **Live** mode changes the on-air map directly.

### 2.7 First-time only: full rehearsal

Before the first real broadcast on a new OBS computer, run the **Two-computer check before a broadcast** at the end of [Live Map and Producer Deck](live-map.md): preview vs. live, control hand-off, annotations, a 30-second network unplug, refresh, revoke.

## Phase 3: During the broadcast

| To… | Do this |
|---|---|
| Change the shot | Prepare it in the preview, then **Take Live**. |
| Follow a moving storm hands-free | **Automatic sync** (streams every preview change to air). Turn it off afterwards. |
| Make sure nothing changes on air | **Lock live map**. |
| Start the next shot from what's on air | **Copy on-air map to preview**. |
| Jump to a new warning | **Go to it** on the new-warning toast (never shown on air), or **Newest TOR / SVR / FFW** on the Deck. |
| Hand the map to another producer | **Release control** / **Transfer control**. If the controller drops off for a minute, another assigned producer can **Take control**. |
| Show the map in a different scene | Cut to any scene that has `NWTT Live Map` (Add Existing). Nothing reloads. |

Watch the **OBS map outputs** health line. If OBS loses its network it keeps showing the last map and catches up when the network returns.

## Phase 4: After the broadcast

- [ ] **Revoke** the OBS URL in **OBS map outputs** (or let it expire; **Renew 12 h** extends a long broadcast). After revocation, expiry or the end of the session the OBS source goes blank and stays blank.
- [ ] **Archive** the session (Live Map session list) once nobody needs it.
- [ ] In OBS, leave the `NWTT Live Map` source in place: next time you only paste the new URL (step 2.4).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Map looks blurry, small text unreadable, or squashed | The Browser Source is the wrong size. OBS creates them at **800 × 600**, so the map is drawn with 800 pixels and stretched to fill the screen. Open the source's properties → **Width 1920**, **Height 1080** (4K canvas: 3840 × 2160). Then right-click the source → **Transform → Fit to screen** (or **Reset Transform**) so it isn't stretched. The Studio's **OBS map outputs** list shows a warning with the size OBS reported until this is fixed. |
| Studio says **hardware acceleration is off** / choppy or slow map | OBS → Settings → Advanced → **Browser Source Hardware Acceleration** on, then restart OBS. Without it the map is drawn on the CPU. |
| OBS source is blank / black | Check **Browser Source Hardware Acceleration** is on and OBS was restarted. Check the URL was pasted completely, including everything after `#t=`. The URL may have been revoked, regenerated or expired: create a new one. |
| Shows **STANDING BY** | Nothing has been taken live yet in this session. **Take Live** in the Studio. |
| Studio says **not connected** | OBS hasn't loaded this URL. Re-paste it, make sure the source is in a scene, then open the source's properties and click **Refresh cache of current page**. |
| Studio says **unstable** | Network on the OBS computer. Use a wired connection; close other uploads. |
| A layer says **DELAYED** / **UNAVAILABLE** | That data source is slow or unreachable from the OBS computer. The last good data stays up; nothing is replaced with sample data. Check **Data sources and freshness** in the Studio. |
| Map reloads every time I cut to the scene | Turn off **Shutdown source when not visible** and **Refresh browser when scene becomes active**; use **Add Existing** instead of separate copies. |
| Choppy radar loop | The OBS computer is short on CPU/GPU. Lower the loop length or switch from mosaic to a single station; close other browser windows. |
| Take Live was refused | Someone changed the preview a moment earlier (the newest preview is now shown; check it and Take Live again), the map is **locked**, or you don't have control. |
| Map is on air but not on the stream | A connected output only means OBS has the map. Check the OBS scene, Restream and the platforms. |
