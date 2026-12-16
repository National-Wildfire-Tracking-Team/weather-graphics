# OBS remote control (Producer Deck → OBS)

Producers switch OBS scenes and show / hide sources (cameras, reporters, the map) from the **Producer Deck**, from anywhere. Nothing needs to be opened on the OBS computer's network: a small **OBS bridge** page runs inside OBS and connects *out* to Graphics Studio.

## One-time setup (broadcaster, on the OBS computer)
1. OBS → **Tools → WebSocket Server Settings** → tick **Enable WebSocket server**. (**Show Connect Info** shows the password if OBS asks for one.)
2. A producer creates a link: Producer Deck → **More ▾ → OBS control…** → **Create link**. By default the link also carries the **NWTT standard scenes** (the **Set up in OBS on connect** menu next to the button; pick another template or team layout, or **No scenes**). The link is shown once; treat it like a password.
3. In OBS: **View → Docks → Custom Browser Docks** → name `NWTT Remote`, paste the link → **Apply**.
4. The dock connects to OBS on its own. If OBS asks for its WebSocket password, type it once; the dock remembers it on this computer and producers never see it.
5. The first time it connects, the dock shows **First-time setup**: the scenes to add, and which camera to use for each camera slot (it guesses from your existing camera sources). Click **Add to OBS**. If OBS already has scenes with the same names, they are updated instead of copied.

That is all. Later shows reuse the same scenes: move the dock to the next session (**OBS control… → Use an OBS computer from an earlier session**) and **Reconnect map & graphics**.

## On air
- Deck → **OBS** panel: scene buttons (red = on air). In OBS Studio Mode a click sets the preview (green) and **TAKE** transitions.
- The sources of the on-air (or preview) scene are listed: click to show / hide.
- Deck buttons and macros: actions **OBS scene**, **OBS preview scene**, **OBS transition**, **OBS source show / hide** (e.g. one button that frames the map *and* cuts to the Map scene).
- Only the session's controller can switch OBS (not map operators). Every command is checked on the server (the scene / source must exist in OBS), audited, and expires if the OBS computer does not pick it up within 15 s.

## Safety
- The dock's **REMOTE CONTROL ON / OFF** switch stops all remote commands at once.
- Remote commands only ever run four OBS requests: switch program scene, set preview scene, Studio Mode transition, show / hide a scene item. No streaming / recording control, settings, stream key or filters.
- Scene builds (below) run only after the broadcaster confirms them in the dock. They only create scenes / sources and change settings of sources that bridge created itself.
- Revoke a link in **OBS control…** if it leaks. Closing the dock only stops remote control; the stream is unaffected.

## Build OBS scenes from Graphics Studio (scene designer)
Lay out OBS scenes on a 16:9 frame and send them to the OBS computer. Open it from:
- the **Live Map** tab → **OBS Scene Designer** (top of the page), or **OBS scenes** on a session's row;
- the sidebar → **Live production → OBS Scene Designer**, or type "scenes" / "lower third" in *Find a page or tool*;
- Live Map Studio → **OBS scenes…**, the graphics console → **OBS scenes**, or the Deck's OBS panel → **Scene designer…**.

Layouts belong to the team, not to a session. Pick the broadcast session to send to in the **send to which session?** menu at the top; you can design and save without one.

1. **Start from a layout.** Click **Templates…** to pick a ready-made scene set; it opens as an editable copy that you save as a team layout. The templates are:
   - **NWTT standard scenes**: scenes 00–10 from the setup guide, with titles, lower thirds and clocks already placed.
   - **Severe weather coverage** (SVR): radar, host + radar, warning banner, chaser live, chaser + radar, host + chaser.
   - **Wildfire coverage** (FIRE): fire map, host + map, field reporter, reporter + map, evacuations panel, official briefing.
   - **Hurricane coverage** (TROP): track map, host + map, landfall watch, reporter live, reporter + map, shelters panel.
   - **Interviews & panels** (INT): host, guest, two-shot, panel of three, host + guest + map.

   Or open one of your team's layouts. Templates themselves never change, so you can always start again from a clean copy.
2. **Edit.** Pick a scene on the left (**+ Scene**, **Duplicate**, ↑ ↓, rename). Add sources from the bar above the frame:
   - **Camera** is a numbered slot (Camera 1–8). The same slot in several scenes is the same camera. The real camera is picked on the OBS computer.
   - **Live map** is this session's live map output. **Live graphics** is this session's graphics output (transparent while nothing is on air).
   - **Reporter / SRT feed**: an `srt://`, `rtmp(s)://`, `rtsp://` or `https://` address, e.g. a reporter's SRT read address from the relay. It is stored in the layout, so the team can see it.
   - **Web page** (`https://` only) and **Colour background**.
   - **Text box**: your text (several lines are fine), font (Oswald, Barlow Condensed, Barlow, Merriweather, Roboto Mono), size, colour, alignment, bold / italic / CAPITALS / shadow, and an optional background box (colour, opacity, padding).
   - **Lower third**: the NWTT name strap (dark slab, red accent bar), a name or headline and a line under it; the accent colour can change. Text sizes follow the box height.
   - **Clock**: the time in a chosen zone (Pacific … Eastern, Alaska, Hawaii, UTC, or the OBS computer's own time), 12 / 24-hour, seconds, zone name (e.g. MST), with the same text styling as a text box.
   - **Image / logo**: an `https://` image (PNG, JPG, SVG, GIF, WebP; transparent PNGs stay transparent), fitted inside the box or filling it.
   - **Ticker / crawl**: a newsroom ticker across the bottom. Type the headlines one per line (up to 30, 200 characters each). **Crawl** scrolls them right to left without a break (speed 20–600 px per second); **Flip** shows one headline at a time, each for 2–30 seconds, the next sliding up into place. An optional tag slab on the left (e.g. LATEST, WEATHER ALERT, up to 24 characters) in its own colour, plus font, size, colours and a background band. The bullets between headlines take the tag colour.

   - **Warning bar (live NWS)**: a two-row bar along the bottom that goes through every active NWS warning that matches, one crawl pass each, most dangerous first. Left: a countdown to expiry ("EXPIRES IN 18 MIN", with "1/3" when there are several) over the warning type in its official NWS colour (Tornado Emergency and PDS tornado warnings are named as such). Right: the counties over a crawl of the warning's own text and details: where the storm is and where it's moving, hazard, impacts, tornado (radar indicated / observed), damage threat, max wind, max hail, storm motion, places included, and the expiry time. Choose the **warnings** (tornado, severe thunderstorm & flash flood; tornado only; flash flood & flood; winter; fire (red flag, fire warning, evacuation); every land warning), the **states** (e.g. `IL, OH`; empty = the whole US), the crawl speed, and whether the bar **says so or hides** when no warnings are active.
   - **New-warning banner (live NWS)**: transparent until the NWS issues a new warning that matches, then it slides in with the warning type, **locations**, **threats**, **source** (e.g. radar indicated) and the expiry time, holds for 5–120 seconds (default 20) and slides away. Several at once queue up, most dangerous first; an upgrade to a Tornado Emergency or PDS warning also shows. A warning that was already out when OBS opened the page, or one already shown, isn't shown again. Place it over your ticker so it takes over that spot. In the designer it shows the latest active warning, labelled as a preview; to check it in OBS, add `&test=1` to the end of its address there (Browser Source properties) to show the latest active warning once.

   Both warning elements read the National Weather Service's public alerts (api.weather.gov) in OBS's own browser every 30 seconds; nothing is typed or made up. While loading, when the NWS can't be reached and when nothing is active they say so. They keep running while hidden in OBS, so the banner never misses a warning.

   Text boxes, lower thirds, clocks, tickers and images are drawn in the frame exactly as OBS will show them. In OBS they are Browser Sources on an NWTT page (`/broadcast/element.html`), so fonts look the same on Windows and Mac. To change one later (e.g. new reporter name), edit it in the designer and send the scene again: the old scene stays and the new one is added with " (2)".
3. **Arrange** (works like a design tool):
   - **Select**: click a source; Shift- or Ctrl-click adds or removes one; drag on an empty part of the frame (or on a locked background) to select everything inside the box. **Ctrl+A** selects all, **Esc** clears.
   - **Move**: drag. Sources snap to the frame edges and centre lines and to the edges and centres of the other sources (pink guide lines show what lines up), otherwise to a 10 px grid; hold **Alt** to place freely. Arrow keys nudge 1 px (Shift: 10 px). Several selected sources move together.
   - **Resize**: drag any of the 8 handles on the selected source (corners and edges). Cameras, feeds, the map and graphics keep 16:9 (corner handles only); hold **Shift** on a corner to keep the shape of the others. The size shows next to the box while you drag.
   - **Edit text on the frame**: double-click a text box or lower third and type; **Esc** (or a click elsewhere) finishes, **Enter** finishes a lower third's line. Double-clicking a ticker, clock, feed, image or camera jumps to its main setting on the right.
   - **Floating toolbar** over the selection: font, size (− / +), colour, bold, italic, CAPITALS and alignment for text, clocks and tickers; accent colour for lower thirds; forward / backward, lock, duplicate, delete and **⋯** (more). With several selected it adds align buttons.
   - **Right-click** a source: copy, paste, duplicate, bring to front / forward, send backward / to back, centre on the frame, lock / unlock, hidden in OBS at first, delete.
   - **Undo / Redo** (buttons above the frame, **Ctrl+Z** / **Ctrl+Shift+Z** or **Ctrl+Y**): every change, up to 100 steps; quick arrow-key nudges undo together.
   - **Copy / paste**: **Ctrl+C**, **Ctrl+X**, **Ctrl+V** (also into another scene or another layout, at the same place; pasting onto the same scene steps 20 px), **Ctrl+D** duplicates. **Delete** removes the selection.
   - **Lock** a source (right-click, the floating toolbar, the 🔒 in the source list or *Locked* in its settings) so it can't be moved, resized or deleted by accident, e.g. a background; dragging on a locked background selects what's on top. The lock is saved with the layout; OBS ignores it.
   - **Align**: one source lines up on the frame (left, centre, right, top, middle, bottom); several line up with each other, and 3 or more can be spaced evenly. **Place** presets (full screen, halves, picture-in-picture corners, side-by-side) and X / Y / size boxes still work.
   - **Source list** (right panel, top source first): click to select (Shift adds), drag a row to change what is in front, 👁 to start a source hidden in OBS (show it from the Deck), 🔒 to lock. Live graphics let clicks through on the frame (they are transparent in OBS); select them in the list.
   - **Scenes** on the left show a small preview of each scene. **⌨ Shortcuts** lists all of the above.
4. **Save** stores the layout for the whole team (producers and administrators edit; everyone can view). Every layout is checked on the server: at most 20 scenes and 24 sources per scene, unique scene names, only the allowed source types and addresses.
5. **Send to OBS…** needs session control and a connected OBS bridge. Tick the scenes to send.
6. **On the OBS computer** the bridge dock shows *"… wants to add N scenes to OBS"*. For each camera slot the broadcaster picks an existing OBS source (a camera named `NWTT Camera n`, or the nth capture device, is pre-selected), **New camera source**, or **Leave out**. Then **Add to OBS** or **Decline**. The designer shows the result.

What the build does in OBS:
- **New scenes are added**; when a name is taken and you chose *add a new copy*, " (2)" is added. Nothing is renamed or switched.
- **Scenes already in OBS are updated in place** (the default in **Send to OBS…** for a scene whose name OBS already has; choose *add a new copy* instead to keep the old one). The scene gets the new layout: the `NWTT …` sources in it are replaced (a text box, lower third or clock that only this scene uses is changed in place; one that is no longer in the layout is removed, and OBS deletes it). Sources the broadcaster added to that scene by hand stay, underneath. A camera picked from the broadcaster's own sources is kept, not duplicated.
- Positions are scaled to OBS's canvas (e.g. 1280×720). Cameras and feeds fit inside their box; other sources stretch to it.
- The live map and live graphics become one Browser Source each (`NWTT Live Map`, `NWTT Live Graphics`), shared by all scenes. Each build issues fresh 72-hour output links for them (counted in the 10 active outputs per session). The links go to the OBS computer once and are never readable from the command queue.
- New sources are named `NWTT …` and remembered by that bridge. A later build reuses the live map / live graphics / camera sources it made (refreshing the output link) instead of making duplicates; every other source (text, colours, feeds, web pages) gets its own new source, so two with the same name never overwrite each other. A new camera source can be pointed at a device in the dock (**New camera sources**).
- After an update of Graphics Studio, refresh the dock on the OBS computer (right-click it → Refresh) so it knows the newest source types; an old dock declines scenes it cannot build.
- A build (or a removal / reconnect, below) waits up to 15 minutes for the broadcaster. Only one can wait per bridge at a time, and none while remote control is switched off.

## Remove scenes from OBS
Scene designer → **Remove from OBS…** → tick the scenes → **Remove from OBS**. The broadcaster confirms in the dock.
- The scene on air (and the Studio Mode preview scene) can't be removed: switch away first. OBS always keeps at least one scene.
- OBS deletes sources that only the removed scenes used. If any of those are the broadcaster's own (not made by NWTT, e.g. a webcam that is only in that scene), the dock names them before they confirm, so they can decline.
- Your team layouts in Graphics Studio are not affected.

## The same OBS scenes, show after show
OBS keeps the scenes in its scene collection, so they are built once. Only two things belong to one broadcast session: the OBS dock's link, and the output links inside the `NWTT Live Map` / `NWTT Live Graphics` sources. For the next show:
1. Create the new session (Live Map tab).
2. In it, open **OBS links…** (scene designer, Producer Deck → OBS control…, or Live Map Studio). Under **Use an OBS computer from an earlier session**, press **Use for this session** next to the OBS computer. The dock on that computer reconnects by itself within about 10 seconds: nothing to paste. The link is renewed to at least 24 hours.
3. Press **Reconnect map & graphics** (scene designer or OBS links…). The broadcaster confirms in the dock; the live map and live graphics sources now show the new session, and every scene keeps its layout.

Ending a session no longer revokes its OBS dock link: the dock says the session ended and waits. Graphics and map output links are still revoked when a session ends. Only links that were never revoked can be moved, and only by an administrator or a producer of the old session who controls the new one. A link revoked by hand never comes back. Deleting the old session deletes its OBS link too, so move the link first.

After this update, refresh the dock once on the OBS computer (right-click it → Refresh) so it knows how to update, remove and reconnect, and keeps waiting when a session ends.
