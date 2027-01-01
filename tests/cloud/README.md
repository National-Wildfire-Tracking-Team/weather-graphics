# Phase 2 cloud tests

These run against a **local** Supabase stack only. They create their own test users (`*@test.nwtt.local`) with the local service-role key, which is used only inside the test process. They refuse a non-local database unless `ALLOW_REMOTE_TEST_DB` is set; never set it for production.

## Run

Docker, Node 22 and the pre-installed Playwright Chromium are required.

1. Install the test dependency (`@supabase/supabase-js`, pinned):

   ```bash
   cd tests/cloud && npm ci
   ```

2. Start the local stack from the repo root. It applies `supabase/migrations`:

   ```bash
   npx supabase@2.122.1 start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit
   # producerlinks.* / hostlinks.* need anonymous sign-ins: supabase/config.toml has enable_signup and enable_anonymous_sign_ins on
   ```

3. Serve the site:

   ```bash
   cd site && python3 -m http.server 8765
   ```

4. Run the suites from `tests/cloud`:

   ```bash
   node backend.test.mjs
   ```

   ```bash
   node live.e2e.mjs
   ```

   ```bash
   node map.test.mjs
   ```

   ```bash
   node livemap.test.mjs
   ```

   ```bash
   node deletesession.test.mjs
   ```

   ```bash
   node endsession.test.mjs
   ```

   ```bash
   node obsmanage.test.mjs
   ```

   ```bash
   node obsmanage.e2e.mjs
   ```

   ```bash
   node obscanvas.e2e.mjs
   ```

   ```bash
   node obswarn.e2e.mjs
   ```

   ```bash
   node livemap.e2e.mjs
   ```

If the Supabase CLI isn't on your PATH as `npx supabase`, set `SUPABASE_CLI=/path/to/supabase`, or provide `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` from `supabase status -o env`.

## What they cover

- **`backend.test.mjs`** (114 checks), using real Auth, PostgREST, Storage and Realtime:
  - roles and membership, and anonymous/non-member denial
  - RLS on every table
  - shared project editing, locking and optimistic concurrency
  - approval rules and revisions
  - template and asset permissions, storage folder and MIME rules (no SVG)
  - session visibility, preview validation (PNG signature and 1920×1080)
  - Take Live / Update Live / rollback / clear, version conflicts, two simultaneous publishes
  - control transfer and administrator override
  - expiry, output-token issue / renew / revoke, output read-only access
  - the Realtime nudge, rate limiting, ending a session, and the audit trail
- **`live.e2e.mjs`** (63 checks): **Producer on Computer A → Supabase → OBS Browser Output on Computer B**, plus a second producer (C), a viewer, and offline or unconfigured browsers. Each "computer" is an isolated browser context with its own storage and sign-in. It covers:
  - sign-in UI, session creation, Preview, OBS output URL
  - transparent 1920×1080 output with no UI, and Take Live via Realtime (~0.1–0.2 s locally)
  - output health in the console, Update Live with a cut, and fade by default
  - network interruption and reconnection, rollback, and stale-contact hiding
  - expiry, revocation, control transfer seen on another computer
  - explicit migration of local projects, cloud sync, offline draft and recovery, opening the shared project on another computer
  - incident fact-panel attribution (mock incident data; the IPAWS archive labelled as delayed; social posts excluded)
  - viewer restrictions, ending a session, and resilience when the cloud is unreachable or not configured
  - refusal of secret keys

No public livestream, OBS installation or Restream account is needed.
- **`map.test.mjs`** (41 checks), Phase 3 live broadcast map (Sentinel Broadcast Mode):
  - map state read access (assigned members only, never anonymous) and shape validation (camera, zoom, pitch, ≤ 300 annotations)
  - controller-only, version-checked publishing; two simultaneous publishes (exactly one wins); first publish marks the session live
  - live-control mode (controller only), 20 rapid streamed publishes accepted in order
  - map-scoped OBS outputs: a map token can't read graphics and a graphics token can't read the map; heartbeat and health
  - the Realtime nudge carries only the map version; control transfer applies to the map; presets permissions; revocation and ending a session

The browser side of Phase 3 (Computer A control center → Computer B OBS output at 1920×1080) lives in the Sentinel repository: `Tests/e2e/broadcast-two-computer.spec.ts`, run against this same local stack (see `docs/broadcast-mode.md` there).
- **`controlcenter.e2e.mjs`** (11 checks), the one control center: Graphics Studio's Live Broadcast Control with Sentinel's map control embedded. Needs a Sentinel dev server (see the file header) and `SENTINEL_URL`; skipped otherwise. Covers: one page with graphics and the Live map panel, sign-in handed to the panel (no second sign-in), Take Live from the panel reaching an OBS map output, token refresh hand-over, Sentinel's standalone pages redirecting to the control center, a page on another origin unable to sign the panel in, and sign-out.
- **`relay.test.mjs`** (14 checks): the field reporter relay preview login (`relay_config`, `gs_relay_preview`, `gs_set_relay_config`): admins set it, every approved role reads it, unapproved/anonymous/direct table access refused, audit without the password.
- **`reporters.e2e.mjs`** (11 checks): the Field reporters panel in Live Broadcast Control with a simulated relay (WHEP): not configured, offline and refused states, WHEP offer + Basic auth sent only to the relay, automatic retry, list changes, unapproved accounts see nothing. Real video needs the deployed relay and a phone.
- **`deckreporters.e2e.mjs`** (19 checks): Producer Deck → Field reporters with a simulated relay and simulated OBS: tiles per approved reporter, OBS source found by name, Put on air (offline confirm, shows the reporter's source, hides the others in the scene, switches scene), switching reporters, hand-picked source and back to automatic, Studio Mode → OBS Preview, refused without control, only the allowed OBS requests.
- **`obsreporters.test.mjs`** (31 checks): `bc_obs_reporters` (OBS bridge reporter check): bad/revoked/expired/ended links refused, approved reporters only, SRT address, one read login per OBS link (password returned only when made or replaced, hashed in `relay_readers`), `gs_relay_auth` accepts it and refuses it once the link is revoked, audited, rate limited.
- **`obsreporters.e2e.mjs`** (28 checks): the OBS bridge dock with simulated OBS: *Field reporter sources* card lists missing reporters, Add to OBS creates hidden `Reporter · …` Media Sources with the relay read address in the right scene, existing ones left alone, Not now, no SRT address configured, lost password → new login and owned sources updated, relay passphrase in every address, out-of-date sources (no passphrase / new passphrase) offered as Update in OBS.
- **`talkback.test.mjs`** (43 checks): crew talkback backend (`bc_talk_join` / `bc_talk_leave` / `bc_talk_signal`, `talk_peers`, `talk_signals`, `talk_scanners`): only people who can see the session join; signals readable only by the addressee (not the sender, not administrators); no signalling without joining, as someone else's client, to someone who left, oversized or unknown kinds; no direct table writes; scanner list editable by producers/admins only, https only; ending the session removes everyone.
- **`talkback.e2e.mjs`** (47 checks): four browsers with fake microphones on `talk.html` (desk, field reporter, graphics, scanner radio): everyone links; no audio until push-to-talk; talk to everyone / one person (others hear nothing); held key and lock-on; per-person mute; scanner radio always on and dipped while the desk talks; stream scanner list (https only) plays; web player pages (Broadcastify) open in their own window; connection status per scanner (Connected, Reconnecting… after a drop then Connected again, No audio, Player open / closed, connected count); Talkback buttons in Live Map Studio, graphics console and Producer Deck; leaving and ending the session. Audio is measured from WebRTC stats.
- **`livemap.test.mjs`** (73 checks), Phase 4 backend: Map Operator role and assignment; shared preview (version conflicts, roles, validation, never on air); Take Live of an exact preview version; Sentinel's direct publish still working; lock (blocks publish / Take Live, preview still editable, admin unlock); heartbeats (server time, presence, output health); acquire / release / disconnected / admin override / transfer to an operator, audited with reasons; operators refused for graphics, members and ending; rename / remove member; deck profiles RLS; ending stops map outputs.
- **`deletesession.test.mjs`** (27 checks): `bc_delete_session`: who can delete (admin, the session's creator or assigned producer; not viewers, editors, broadcasters, other producers or anonymous), version conflicts, refused while live / interrupted or while the live map is on air until ended, cascade removal of map state and output tokens (OBS link stops working), audit log entry kept.
- **`endsession.test.mjs`** (26 checks): `bc_end_session`: who can end (admin, the session's creator, assigned producer, controller or producer member, without holding control; not viewers, editors, broadcasters, unassigned producers or anonymous), version conflicts, effects (ended, live graphic cleared, map and graphics outputs revoked so OBS goes blank, 'end' live event, audit entry), ending twice refused, nothing taken live afterwards, ended draft with nobody in control, admin override.
- **`obsmanage.test.mjs`** (46 checks): reusing OBS scenes across shows: `build` with scenes to update in place (validated against the layout and OBS's scene list), `remove` (producers only; never the program / preview scene or the last scene), `relink` (fresh map / graphics links only for the NWTT live sources OBS has), ending a session keeps the OBS dock link (bridge sees "ended", no commands) while revoking outputs, `bc_obs_move_bridge` (old session must have ended, producer of the old session with control of the new one, renewed to 24 h, audited on both, revoked links never move).
- **`obsmanage.e2e.mjs`** (31 checks): scene designer → server → OBS bridge → simulated OBS (`fakeobs.mjs`): send, update in place (no " (2)" copies, old NWTT sources released, the broadcaster's own source and webcam kept), mixed add + update, remove (on-air scene not offered, the dock names the broadcaster's own sources that would go), end the session (dock waits), move the link to the next session (same dock reconnects), reconnect live map / graphics to it.
- **`obscanvas.e2e.mjs`** (63 checks): the scene designer's Canva-style editing (click / Shift-click / rubber-band select over a locked background, 8-way resize, smart guides with exact centre snap, group move and align, undo / redo, arrow nudges, Delete, copy / paste across scenes, duplicate, right-click menu, inline text and lower-third editing, floating toolbar, source-list drag reorder, locks saved by the server) and tickers: crawl and flip in the frame, saved and validated by the server (no headlines / bad speed refused), sent to the simulated OBS as NWTT element pages, the crawl page scrolling and the flip page changing headline.
- **`obswarn.e2e.mjs`** (22 checks): the live NWS warning bar and new-warning banner added from the designer toolbar, their settings (warnings, states cleaned to codes, speed / time on screen), drawn in the frame from the NWS feed (answered from `tests/fixtures/nws-warnings.json`), saved and validated by the server (bad states refused), sent to the simulated OBS as running Browser Sources, the bar page asking the NWS only for its states and warnings and crawling, and the banner's `&test=1` check.
- **`livemodes.e2e.mjs`** (29 checks): Live Map Studio Build / Live modes: layout at four screen sizes, scenes (load into the preview, never straight to air; ON AIR marker; Previous / Next; save, thumbnail, reorder), views, quick layers, and that switching modes or resizing the window never moves the shared camera.
- **`livemap-sites.e2e.mjs`** (7 checks): radar sites drawn on the preview when single-station radar is chosen, clicking a site selects it (highlight and dropdown follow), clicking a storm report opens its details.
- **`livemap-batch.e2e.mjs`** (20 checks): Level 3 storm-relative velocity, echo tops, VIL and hydrometeor classification (decoded, drawn, titled, class legend), 2nd tilt (N1B), Level 3 mosaic echo tops, HRRR future radar (frames drawn, labelled as a model forecast with valid time and run, HRRR attribution), SPC Day 1 categorical and Day 2 tornado outlooks, SPC Day 1 tornado hatched (conditional-intensity) areas vs. SPC's own layer (feed, pattern layer, "EF2+ POSSIBLE" legend key), SPC mesoscale discussions, mesocyclones (NMD), a new tornado warning raising a toast whose **Go to it** selects and frames it (test-only alert injected into the feed, removed afterwards).
- **`livemap-batch2.e2e.mjs`** (10-11 checks): GOES Air Mass / Fire Temperature / GOES-West GeoColor tiles from NASA GIBS, NWS river gauges (legend + click popup), VIIRS fire hotspots, NOAA smoke forecast tiles with valid time, NHC 64 kt wind probabilities (or none active), storm-cell popup (skipped when no cell is tracked).
- **`livemap.e2e.mjs`** (62 checks), Phase 4 browser end to end with real public data: Studio on computer A, OBS output on computer B (1920×1080 and 3840×2160), Producer Deck on computer C (another producer) and on a second device: standby, preview privacy, Take Live latency, identical framing at both resolutions, real MRMS radar and a decoded NEXRAD Level 3 velocity scan on the output, Deck button state from the synchronized state, Preview vs Live mode and control, macros, shared loop timing, annotations with undo / redo, layout persistence across devices, closing the Deck, refresh, an offline output catching up, lock, presets, viewer restrictions and revocation. Network-dependent checks are skipped (not failed) if a public source is down.
