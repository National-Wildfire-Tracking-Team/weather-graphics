# OBS remote control (Producer Deck → OBS)

Producers switch OBS scenes and show / hide sources (cameras, reporters, the map) from the **Producer Deck**, from anywhere. Nothing needs to be opened on the OBS computer's network: a small **OBS bridge** page runs inside OBS and connects *out* to Graphics Studio.

## One-time setup (broadcaster, on the OBS computer)
1. OBS → **Tools → WebSocket Server Settings** → tick **Enable WebSocket server**. **Show Connect Info** gives the port (4455) and password.
2. A producer creates a link: Producer Deck → **OBS control…** (or Live Map Studio → Producer Deck → **OBS remote control…**) → **Create link**. The link is shown once; treat it like a password.
3. In OBS: **View → Docks → Custom Browser Docks** → name `NWTT Remote`, paste the link → **Apply**.
4. In the dock, enter the OBS WebSocket password → **Connect to OBS**. It stays on this computer; producers never see it.

## On air
- Deck → **OBS** panel: scene buttons (red = on air). In OBS Studio Mode a click sets the preview (green) and **TAKE** transitions.
- The sources of the on-air (or preview) scene are listed: click to show / hide.
- Deck buttons and macros: actions **OBS scene**, **OBS preview scene**, **OBS transition**, **OBS source show / hide** (e.g. one button that frames the map *and* cuts to the Map scene).
- Only the session's controller can switch OBS (not map operators). Every command is checked on the server (the scene / source must exist in OBS), audited, and expires if the OBS computer does not pick it up within 15 s.

## Safety
- The dock's **REMOTE CONTROL ON / OFF** switch stops all remote commands at once.
- The bridge only ever runs four OBS requests: switch program scene, set preview scene, Studio Mode transition, show / hide a scene item. No streaming / recording control, settings, stream key, filters or inputs.
- Revoke a link in **OBS control…** if it leaks. Closing the dock only stops remote control; the stream is unaffected.
