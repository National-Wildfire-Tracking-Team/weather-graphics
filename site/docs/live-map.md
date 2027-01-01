# Live Map and Producer Deck

The **Live Map** tab is NWTT's live broadcast map: a producer prepares the map in a private **preview**, takes it **live**, and OBS shows the live map through a **Browser Source**. A **Producer Deck** (a web Stream Deck) lets producers run the map from another computer, a tablet or a touchscreen.

There are three screens, all tied to one broadcast session on the server:

| Screen | Where | Who |
|---|---|---|
| **Live Map Studio** | Graphics Studio → **Live Map** → a session (`#/live/<session>`) | Producers and map operators |
| **Producer Deck** | **Deck** in the Studio header, or its URL: `/studio/live-map/control/<session>` | Producers and map operators, any device |
| **Broadcast output** | `/broadcast/live-map/<session>#t=<token>` in an OBS Browser Source | OBS, no account |

Each session's graphics console (Preview → Take Live of Graphics Studio graphics) is still there: **Graphics & OBS** in the Studio header, or `#/live/<session>/graphics`.

## Before a broadcast (once)

1. An administrator gives each person a role in **Team and permissions**: *Producer* (creates and runs sessions), *Map Operator* (prepares and, with control, runs the map of sessions they are assigned to), *Broadcaster* (creates OBS outputs for assigned sessions), *Viewer*.
2. A producer creates a session in **Live Map** (title, type, optional incident). The creator controls it.
3. In the Studio, open **Session, people and control** and assign the other producers and map operators.

**Ending a session:** when the broadcast is over, press **More → End session** in the Live Map Studio header (or **End** in the session list, or **End session** in the graphics console). Administrators and any producer of the session can end it, even without holding control (e.g. after the controller has left). Ending clears the live graphic, makes every OBS output for the session (graphics and live map) go blank and stop working, stops Producer Deck links from publishing, and makes the session read-only. The OBS remote-control (dock) link is kept, so the same OBS computer and its scenes can be used for the next session: see *The same OBS scenes, show after show* in the OBS remote control guide. It stays in the list so you can review, archive or delete it.

**Deleting a session:** administrators, and the producer who created or runs a session, see **Delete** next to it in the Live Map session list. A session that is on air (or whose live map was taken live and not yet ended) can't be deleted: end it first (see above). Deleting removes its live map, preview, members, graphics history and every OBS output URL and Producer Deck link for it. Graphics Studio projects, map presets, Deck layouts and OBS scene layouts are kept, and the deletion is recorded in the activity log.

## Build and Live modes

The **Build | Live** switch in the Live Map Studio header changes which controls you see. It never changes the preview or what is on air.

- **Build** has everything: all layers, radar sources, overlays, warnings and fires lists, OBS outputs, people and control. Less-used sections start folded; one you open stays open on that computer.
- **Live** keeps only what you need during the show: **Scenes**, **Views**, **Quick layers**, drawing tools, the map, playback, the ON AIR monitor and **TAKE LIVE**.

A session opens in Build until something has been taken live, then in Live. Your own choice is remembered per session on that computer.

**Scenes** are the team's saved presets followed by eight starter scenes (radar, warnings, velocity, satellite, storm reports, future radar, SPC outlook, wildfires). Starter scenes keep the current view. Click a scene, or use **Previous / Next**: it loads into the **preview**, and TAKE LIVE puts it on air (with **Automatic sync** on, it goes straight to air). The scene that is on air is marked ON AIR; a scene you have since adjusted says *changed*. **Save view** saves the preview as a new team scene (rename, update or delete it in Build → Saved presets). Drag scenes to reorder them; the order and the thumbnails belong to that computer only.

## Running the map

1. **Prepare in the preview** (yellow frame, "PREVIEW — NOT ON AIR"). Pan and zoom the map, search a place (city, address or `lat, lon`), pick a region, switch the radar product or station, toggle layers, adjust opacity, choose the basemap and overlays, select a warning or a fire, and draw annotations. Every change is saved to the server as the session's shared preview; other producers see it, nothing goes on air.
2. **Check what is on air** in the red **ON AIR** monitor (right panel in Build, under the scenes in Live). It is exactly what the OBS outputs show. The line under it says whether the preview differs from air, and how.
3. **Take Live.** The exact preview version you were looking at becomes the live map. If someone changed the preview a moment earlier, Take Live is refused and the latest preview is shown, so you never send something you did not see.
4. **Automatic sync** (optional, confirmed) streams every preview change straight to air, camera moves included. Use it for a moving segment and switch it off afterwards.
5. **Lock live map** freezes what is on air: Take Live, automatic sync, the Deck in Live mode and Sentinel's panel are all refused until it is unlocked (by the controller or an administrator). The preview can still be prepared.
6. **Copy on-air map to preview** starts the next shot from what is live. **Reset preview** returns to the national default.

### Control

One person **controls** the session at a time; only the controller can take the map live or change it directly. Use **Take control** / **Release control** in the Studio or Deck header, or **Transfer control** under *Session, people and control*. If the controller's Studio or Deck has not been seen for a minute (closed laptop, lost network), another assigned producer or map operator can take control; the live map keeps its last state meanwhile. Administrators can override (audited). Every control action is in the session's **Activity** log.

## Radar

All Live Map radar is **NOAA NEXRAD Level 3 on AWS** (Unidata bucket; decoder ported from Sentinel). No MRMS, no third-party tile service. (The graphics editor's radar layers still use MRMS.)

- **Mosaic (all radars in view):** every operating WSR-88D whose coverage reaches the view (the 30 nearest the centre at most), each drawn as its own sweep with the radar nearest the centre on top. Products: **reflectivity** (N0B), **precipitation rate** (DPR), **1-hour rainfall** (DAA), **3-hour rainfall** (DU3, hourly), **storm total rainfall** (DTA), **echo tops** (EET, kft) and **VIL** (DVL, kg/m²). Frames are on a shared 5-minute grid (hourly for 3-hour rainfall); each radar shows its newest scan at or before the frame time, so a loop moves all radars together. Radars that are down or have no scan near the frame time leave a gap (never filled in). Zoomed far out, fewer radars than the view covers are drawn (cap of 30).
- **Single NEXRAD station:** base reflectivity, base velocity, **storm-relative velocity** (N0S, 16 levels, kt), correlation coefficient, differential reflectivity, **hydrometeor classification** (N0H: rain, heavy rain, big drops, graupel, hail and rain, large / giant hail, snow, ice…), **echo tops** (EET), **VIL** (DVL), **precipitation rate** (DPR), **1-hour rainfall** (DAA), **3-hour rainfall** (DU3) and **storm total rainfall** (DTA). TDWR stations have reflectivity and velocity only.
- **Reflectivity gate filter:** hide radar returns outside a dBZ range, for example ≥ 20 dBZ to drop clear-air clutter, drizzle and light virga. Studio: **Gate filter** (min – max dBZ, Reset) under the radar product; Deck (Radar page): **Filter +5 dBZ / −5 dBZ**, **Filter 20+ dBZ**, **No filter**. It is part of the session state, so it applies to the preview, the live map and every OBS output alike. It applies to reflectivity at any tilt, the Level 3 mosaic's reflectivity and future radar; other products are never filtered. Gates are cut on the GPU from the decoded values (nothing smoothed). While a filter is on, the on-air legend says so ("FILTERED ≥ 20 dBZ").
- **Tilts:** reflectivity, velocity, SRV, CC, ZDR and hydrometeor classification also come from the 2nd-4th elevation angles (Level 3 N1/N2/N3; the angle depends on the radar's scan strategy and is shown in the station label). Studio: the tilt menu next to the station; Deck: **Tilt up / Tilt down**.
- **Future radar (HRRR or RRFS):** a model's simulated composite reflectivity, hourly from the hour before now for as many hours as the loop length, from Sentinel's AWS model frames (`modelFrames`; newest complete run). Pick the model in Studio (Radar source → Future radar → model) or on the Deck (Radar 2 page: **Future radar HRRR** / **Future radar RRFS**; a Future radar button saved before RRFS keeps whichever model is already picked). **HRRR**: hourly runs to 18 h (48 h at 00/06/12/18Z), usually 3-5 hours old. **RRFS** (NOAA's newer model): runs every 3 hours to 84 h (18 h at 03/09/15/21Z), usually 4-7 hours old because the long runs take ~3 h to publish; flagged as delayed only after 8 h (HRRR after 4 h). The model is part of the session state (`radar.model`), so preview, live and every OBS output show the same one. On air it is always titled **MODEL FORECAST · NOT OBSERVED RADAR · FUTURE RADAR · RRFS MODEL FORECAST** (or HRRR) with the valid time and run ("FORECAST VALID 7:00 PM · RRFS 18Z RUN +6 H"), the legend names the model and the credit line says *Model: NOAA RRFS (dynamical.org, AWS)*; paused, it starts at the first hour.
- **Mesocyclones:** NEXRAD Mesocyclone Detection Algorithm (Level 3 NMD), strength rank 5+: yellow thick ring = low-level, white = elevated. Click one for rank and rotational velocity. These are radar algorithm detections, not warnings. The tornado vortex signature (NTV) and hail index (NHI) products stopped being archived on AWS in 2022, so they are not available; for hail use the hydrometeor classification (hail and rain, large hail, giant hail).
- A radar with no rain sends "no precipitation detected"; it draws nothing and the station label says so. Rainfall and rate are radar-only estimates, in inches (rate in in/h).
- **How it looks:** single-station radar is drawn as true polar gates on the GPU (each bin follows the beam and the range rings, nothing smoothed or resampled), the RadarScope-style look. For the classic look use the **Satellite with labels** basemap (highway shields, city labels), turn on **Radar sites**, **Storm tracks**, the warning types and **Lightning**.
- **Storm tracks:** every storm cell the WSR-88Ds near the view are tracking (NEXRAD Storm Tracking Information, Level 3 NST on AWS): past track (dashed, with past positions), forecast track with a cross tick at 15, 30, 45 and 60 minutes, refreshed every 2 minutes and when the map moves. Part of the Tornado coverage macro.
- **Choosing a station:** pick it from the list, tick **Auto** for the nearest operating station to the map centre, or turn on **Radar sites** and **click a station on the map** (Studio preview or the Deck's preview). Sites are green (WSR-88D), teal (TDWR) or grey (reported down by NWS); the selected one is ringed and labelled. A clicked TDWR falls back to reflectivity for products it doesn't have.
- **Radar sites (WeatherWise-style):** stations are labelled pills (navy WSR-88D, orange TDWR, green the selected one, grey reported down). Click a station to show its radar; click the selected station again to turn its radar off, and again to bring it back. While a station is selected, a **range ring** marks its coverage (the decoded product's real range), and **storm tracks and mesocyclones show only that station's own detections inside its ring**; in mosaic mode each radar's detections are shown, nearer radar first.
- **Playback:** play / pause, previous / next frame, latest, speed and loop length. Every screen picks the frame from the shared server clock, so the Studio, the Deck and every OBS output show the same frame at the same moment. Rainfall accumulations loop by hour. A paused past frame is labelled **PAST FRAME — NOT CURRENT**; radar that has stopped updating is labelled **RADAR DELAYED** with the last scan time.

## Layers and data sources

| Layer | Source | Refresh |
|---|---|---|
| NWS warnings, watches, advisories (tornado, severe, flash flood, watches, fire weather, tropical, winter, or all) | api.weather.gov; drawn as bold outlines in the official NWS hazard colours with a white edge (radar stays visible inside); zone-based alerts from NWS zone shapes | 1 min; expired alerts are removed |
| Wildfire incidents | NIFC WFIGS incident locations | 5 min |
| Wildfire perimeters | NIFC WFIGS perimeters | 15 min |
| Satellite | GOES-East ABI via Iowa Environmental Mesonet (IR, visible, water vapor, with scan time); NASA GIBS (10-minute imagery): GeoColor, Air Mass, Dust and Fire Temperature RGBs, and GOES-West GeoColor, clean IR, visible and Air Mass | 5 min |
| Fire hotspots | NASA FIRMS VIIRS (S-NPP, NOAA-20, NOAA-21) heat detections from the last 24 h, via Esri's public Living Atlas copy; red < 6 h, orange 6–12 h, yellow 12–24 h, size by fire radiative power; click for details. A heat detection, not a confirmed fire | 10 min |
| Smoke forecast | NOAA NWS NDGD near-surface smoke (HRRR-Smoke based) for the current hour, with NOAA's own colour key and the valid time in the legend | 15 min |
| River gauges | NWS river gauges at action stage or above (NOAA riv_gauges MapServer, from NWPS): yellow action, orange minor, red moderate, purple major flooding; click for stage, flood stages and the NWS hydrograph link | 15 min |
| NHC wind probabilities | NHC 5-day probability of 34, 50 or 64 kt winds (NOAA MapServer), coloured by percentage; "No active tropical cyclones" in the legend when there are none | 15 min |
| Lightning | GOES GLM flashes, last 15 minutes, from Sentinel's lightning builder (`lightningUrl`) | 1 min |
| Storm reports | NWS Local Storm Reports (24 h) via Iowa Environmental Mesonet; click a report on the preview for its type, magnitude, place, time, source and remarks (operator screens only, never on air) | 5 min |
| SPC convective outlook | NOAA MapServer (SPC_wx_outlks): Day 1-2 categorical / tornado / wind / hail probability, Day 3 categorical, SPC's colours, key in the legend overlay; tornado / wind / hail also draw SPC's hatched conditional-intensity areas (tornado CIG1 = "EF2+ POSSIBLE") as white hatching, under the radar | 10 min |
| SPC mesoscale discussions | NOAA MapServer (spc_mesoscale_discussion): dashed blue outline with number and expiry; click for a link to the text | 3 min |
| Mesocyclones | NEXRAD MDA (Level 3 NMD on AWS) from the 30 radars nearest the view | 2 min |
| Storm cells | Click a storm-track cell for its ID, direction and speed of motion and the length of its forecast track (NEXRAD NST) | 2 min |
| Radar sites | NWS radar station list (api.weather.gov), click to select | 10 min |
| Observations | Aviation Weather Center METARs as station plots: wind barb, temperature (yellow), dew point (blue, from zoom 6.5); shown from zoom 5.5 | 10 min |
| Tropical cyclones | NHC forecast cone, track and points | 15 min |
| County lines | US Census via us-atlas | static |
| Highways, city labels, state lines, water | the basemap style | — |

If a source fails, its last good data stays up and is labelled **DELAYED** (freshness overlay); a source with no data is labelled **UNAVAILABLE**. Nothing is ever replaced with sample data. *Data sources and freshness* in the Studio lists each source's status.

## On-air overlays

Product title, colour legend, frame time, latest scan, radar station, region, zoom level, clock and date, NWTT branding, map scale, data attribution, freshness warnings, connection-interruption indicator, and the selected warning / incident label. Each can be switched on or off and placed in any corner (or top / bottom centre); **Overlay size** scales them all. Overlays never show expired warnings as current. The Mapbox logo and the attribution line are required by the data and map providers; keep attribution on.

## New warning alerts

The Studio and the Deck watch the NWS alerts feed. When a new **tornado warning, severe thunderstorm warning, flash flood warning or any emergency** is issued (after the page's first load), a toast appears top right with **Go to it** (selects the warning on the preview and frames it) and, if **Sound** is on, a tone (three high beeps for tornado warnings and emergencies). **New warning alerts** in the Studio's left panel: sound on/off and "tornado + emergencies only"; the setting is per computer. The OBS output never shows or plays these. Browsers only play sound after you have clicked the page once. Deck buttons: **Newest TOR** (and Newest SVR / FFW / warning) jump straight to the most recently issued one.

## Annotations

Freehand, arrow, circle (drag from the centre), line, polygon, text label, distance measurement (miles and km) and marker, in eight colours and six thicknesses. Lines, polygons and measurements: click points, double-click (or Enter) to finish. In **Select** mode, click an annotation to remove it. Undo / Redo, Clear all. Annotations are geographic (they stay put when the map moves), are prepared in the preview and go on air with Take Live. They live only in the broadcast state, never in alert or incident data.

## Presets

**Regions** (Continental U.S., Northeast, Southeast, Midwest, Great Plains, Northern and Southern Plains, Gulf Coast, Florida, California, Pacific Northwest, Rocky Mountains, Southwest, Alaska, Hawaii) frame the map with a smooth transition. **Save preview as preset** stores the current view (centre, zoom, bearing, pitch), radar product and station, layers and opacity, basemap and overlays for the whole team; update, rename or delete your own presets. Transition style (fly, ease, cut) and duration are under *Transitions*.

## Producer Deck

Open it from the Studio (**Deck** in the header, or **More → Copy Deck URL** for another device) and sign in with your own account. It shows large, colour-coded buttons:

- **Preview / Live switch:** in Preview mode buttons change the shared preview; in Live mode they change the live map directly (controller only, refused while locked).
- Buttons show the **actual synchronized state** (ring and green dot = active), grey out with the reason when unavailable (no control, locked, nothing selected, unsupported product), and show small status badges (station, speed, counts).
- **Show preview** opens a side panel with the ON AIR and PREVIEW maps, location search, warnings and the largest fires; pan and zoom the preview there. **Larger** enlarges it. **⛶** goes fullscreen.
- **Graphics** (side panel): the session's graphics **Preview** and what is **ON AIR** (the same graphics as the session's graphics console). **+ From library** opens the shared library (shared projects, approved first; producers can untick *Approved only*, Graphics Editors see approved graphics only; non-16:9 graphics can't be picked). Picking one renders it at 1920×1080 and puts it in the graphics Preview with the usual options (transition, expiry, source) and the not-ready-to-air check. **Take Live / Update Live** and **Clear** ask for confirmation and need session control. The first pick loads the graphics engine, so it takes a few seconds.
- **OBS scenes…** opens the OBS scene designer: lay out scenes (cameras, the live map, live graphics, reporter feeds) on a 16:9 frame and send them to the session's OBS computer, where the broadcaster confirms them. See *OBS remote control*.
- **OBS URL…** creates an OBS output URL, lists outputs with their connection status and revokes them.
- Keyboard shortcuts: any button can have one (set in Edit layout).

### Customizing

**Edit layout** lets you: tap a button to change its action, label, icon, colour or shortcut; tap an empty slot to add one; drag a button onto another slot to swap; duplicate or delete; add, rename and delete pages; add **folder** buttons that open another page (with a Back button); set the grid (columns, rows, button size). **Macro** buttons run several validated actions as one change (e.g. *Tornado coverage*: tornado warnings, single-site reflectivity, counties, city labels, radar info and legend). Macros can only contain registered actions; no code is ever run.

Layouts are **profiles** saved to your account, so they are the same on every device. **Profiles…** → Save as new, Rename, Share with team, Export JSON, Import JSON (validated; invalid buttons are skipped), Restore default, Delete. Five default profiles: **Severe Weather**, **Wildfire**, **Hurricane**, **Winter Weather** and **General Disaster Coverage**; editing a default saves your own copy.

## OBS setup

Step-by-step checklist with roles, scene setup and troubleshooting: [Live Map → OBS Setup Workflow](live-map-obs-setup.md).

1. In the Studio, **OBS map outputs** → label (e.g. "Studio B OBS") → **Create OBS URL**. The full URL is shown **once**: **Copy OBS URL**. Treat it like a password.
2. In OBS: **Sources → + → Browser**. Paste the URL. Width **1920**, height **1080** (or **3840 × 2160** for 4K; 1280 × 720 and other sizes and aspect ratios scale automatically and frame the same area). Leave **Shutdown source when not visible** and **Refresh browser when scene becomes active** off. In OBS Settings → Advanced, keep **Browser Source Hardware Acceleration** on (the map needs WebGL).
3. Put graphics overlays (the Graphics Studio graphics Browser Source) **above** the map source. For a map layered over other sources, choose the **Transparent (data only)** basemap: the output then has a transparent background with only the data and overlays.
4. Before anything is taken live the output shows **NWTT LIVE MAP · STANDING BY**. It updates within about a second of Take Live, keeps the last map through a network outage (and catches up afterwards), and restores the latest live map after a refresh. After revocation, expiry or the end of the session it goes blank and stays blank.
5. Each output reports its health to the Studio (*connected*, *updating*, *unstable*, *not connected*). **Renew 12 h**, **Regenerate** (new URL, old one stops) or **Revoke** there.

**A connected output is not a public stream.** The Studio and Deck show whether OBS has the map loaded; whether the stream is live on Restream / YouTube / X is shown only in those services.

## Two-computer check before a broadcast

1. Computer A: the Studio. Computer B: OBS with the map output. Tablet C: the Producer Deck (another producer, signed in).
2. Prepare a region in the preview; B does not change. Take Live; B changes within seconds and shows *connected* in A.
3. On C, switch a radar product in Preview mode; A's preview changes, B does not. Take control on C (after A releases), Live mode, toggle a layer; B changes.
4. Draw a circle on A, Take Live; it appears on B.
5. Close C; B keeps running. Unplug B's network for 30 s, change the map, reconnect; B catches up. Refresh B; it comes back with the latest map.
6. Revoke a spare output; it goes blank.

## Limitations

- Tested in headless Chromium (Playwright) at 1920 × 1080 and 3840 × 2160, the engine OBS's Browser Source is built on — **not yet in OBS itself**. Run the check above in OBS before the first real broadcast.
- Each screen fetches the data itself from the public sources, so OBS machines need internet access to them, and two screens can refresh a source a few seconds apart. Radar loops use the same frame list and clock, but a screen that refreshed the radar list a moment later can briefly have one more frame.
- Single-site radar is decoded on the CPU (about 0.1 s per scan); a 30-frame loop takes a few seconds to prepare on a slow machine. Level 3 has the four lowest tilts only (no full volume / Level 2), and no tornado vortex signature or hail index (not archived on AWS since 2022). Future radar uses the newest complete HRRR or RRFS run built on AWS, so its first hours may already be in the past.
- Observations need the site's `/proxy/awc` rewrite (Netlify); on a plain local server they show as unavailable.
- Lightning depends on Sentinel's GLM builder; if it stops, the layer is labelled delayed / unavailable. The radar mosaic needs one listing and one scan download per radar (up to 30), so it takes longer to fill in than a single station.
- The map uses the Web Mercator projection (radar and satellite imagery are exact in it).
- Physical Elgato Stream Deck and Restream automation are not part of this release; the action system is built so they can call the same actions later.
