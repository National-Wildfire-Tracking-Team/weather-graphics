# Last recorded test results (2026-10-09, headless Chromium, software WebGL, real Mapbox + public data)

| Suite | Result |
|---|---|
| editor.test.mjs | 23 passed |
| editor2.test.mjs | 26 passed |
| map.test.mjs | 29 passed |
| mapexport.test.mjs | 12 passed (DPR 1 and DPR 2) |
| export.test.mjs | 15 passed (DPR 1 and DPR 2) |
| templates.test.mjs | 25 passed |
| app.test.mjs | 14 passed |

Final combined `run-all.sh` run: all seven suites passed, exit code 0.
Not covered: visual regression, other browsers, real GPU rendering, multi-user behaviour (none exists).

## streaming (2026-10-23)
14 passed, 0 failed: OBS 1920×1080 RGBA PNG; StreamYard overlay 1280×720 RGBA under 20 MB; StreamYard background 1280×720 opaque; opaque-overlay and non-16:9 warnings; Plate Builder 1280×720 plate with preview restored. `export` (15) and `mapexport` (12) still pass.

## hazards (2026-10-28)
16 passed, 0 failed (NOAA outlook services stubbed): Sat→Fri default, day mapping of SPC/ERO/Hazards Outlook polygons, exclusive Hazards Outlook end date, thunder toggle, source toggles, failed-source flag, graphic creation with stored days/sources and legend entry. Full `run-all.sh` (11 suites) passed. Also checked by hand against the live services: all five sources load and the Sat Oct 31 – Fri Nov 6 overview renders. `lib.mjs` now finds Chromium via the `/opt/pw-browsers/chromium` symlink (or `CHROME`) when the pinned build path is missing.

## obs / Phase 1 live production (2026-11-18)
`obs.test.mjs`: 43 passed, 0 failed. Covers: config brand defaults; the 11-slot NWTT kit (templates exist, 1920×1080, overlays transparent and full-screen opaque); NWTT templates carry no sample data and demand an as-of time and source; OBS overlay export (1920×1080 RGBA, corners alpha 0, `_obs-overlay` name, OBS-ready tag); OBS full-screen export (opaque, `_obs-full`), including a map graphic; opaque-as-overlay and >45% coverage warnings; not-ready-to-air confirmation (cancel / export anyway / once per dialog); Save to folder + Overwrite (stubbed File System Access API); project import keeps its name; incident graphics show DATA AS OF the fetch time; guide/onboarding render, list every scene 00-10, file-name table matches the exporter, no keys in docs, renderer creates no markup from text.
Full `run-all.sh` (15 suites): all pass except two that were investigated: `templates` "template duplicated" used a fixed 500 ms wait that the larger library (74 templates) outgrew. It now waits for the duplicate tile (25/25). `tabs` hit a CAL FIRE CORS error on a local server once (unrelated code; the README notes CAL FIRE only works through the Netlify proxy). It passed 13/13 on re-run. `streaming` 14/14 with the OBS file name updated to `_obs-overlay`; `DPR=2 export` 15/15.

## Phase 2: live graphics, shared cloud (2026-11-18)
Local Supabase stack (CLI 2.122.1, Postgres 17, Auth, PostgREST, Storage, Realtime), headless Chromium.
- `tests/cloud/backend.test.mjs`: 101 passed, 0 failed (auth, roles, RLS on every table, shared projects, approval, revisions, templates, assets/storage, sessions, preview validation, Take/Update/Rollback/Clear, version conflicts and simultaneous publishes, control transfer/override, expiry, output tokens, rate limit, Realtime nudge, end session, audit).
- `tests/cloud/live.e2e.mjs`: 53 passed, 0 failed on the final runs (Computer A producer → Supabase → Computer B OBS output; C second producer; viewer; offline and unconfigured browsers). One intermittent failure was found while developing ("producer2 sees the controls", about 1 run in 6). Cause: overlapping console refreshes could apply an older response last. Fixed by applying only the newest refresh and never a lower session version; it has passed on every run since.
- Existing suites (`run-all.sh`, 15 suites): all pass; `tabs` updated for the fourth top tab (Live Broadcast Control).
Not covered: a hosted Supabase project, OBS's own CEF browser, real email delivery.

## Pending approval + console lifecycle fix (2026-11-18)
- Backend: pending-approval checks added (admin-only listing, decline, re-approve, audit), 114–115 passed (the last-admin check only runs when the test DB has exactly one admin).
- End-to-end: 62 passed on every run (7 runs). Adds the administrator UI (pending count, Approve with role, Decline), Request access when self sign-up is off, and unapproved accounts seeing nothing.
- Fixed a real bug behind the earlier intermittent "producer2 sees the controls" failure: a console built by a superseded render shut down the visible console's Realtime and polling, freezing it. Consoles now start only once attached, clean up only themselves, and the app re-renders on cloud events only when sign-in state or role changes. The new regression test fails on the old code ("Reconnecting (polling)") and passes on the fix.
- Existing suites touched (tabs 13, app 14, templates 25, obs 43): all pass.

## 2026-11-30: sidebar consolidation + HRRR/GFS on any graphic
- Sidebar cut from 19 entries to 11 sections with sub-tabs, a find box, and aliases for old routes. Suites updated for the new nav (editor, editor2, export, map, outlooks, regional, alerts, hazards, models).
- `tabs` 22 checks: new section, sub-tab, alias and find-box checks pass; the only failure is the known CAL FIRE CORS error on a local server (needs the Netlify proxy).
- `models` 21/21 (live AWS): adds editor checks (values at Nashville/Memphis, source line, Honolulu reported outside the HRRR grid, GFS precipitation added as a map layer with color bar).
- editor 23, editor2 26, map 34 (one earlier run failed with a race while another suite ran in parallel; passed on re-run alone), alerts 13, hazards 16, app 14, outlooks 7, regional 12, export 15: all pass.

## 2026-11-30: animated GIF export + Today's Risks
- `gif` 10/10 (live AWS): encoder round-trip decoded by Pillow (frames, sizes, durations, pixel colors incl. changed-rectangle frames), single-frame GIF from the dialog, HRRR F01–F03 loop (3 frames, 960×540, 750/750/1500 ms, frames differ).
- `todayrisks` 10/10: 14 products each show risk / none / failed (live: WPC WSSI with a real winter storm, 4"+ snow; SPC and ERO stubbed), general thunder ignored, two-panel and combined graphics.
- `tabs` updated for the new first Weather data sub-tab (only failure: the known local CAL FIRE CORS error); alerts 13, hazards 16 pass.

## 2026-11-30: 2024/2025 burn scars
- `burnscars` 11/11 (live NIFC): 1,002 (2025) and 1,133 (2024) perimeters of 100+ acres, 1,000-acre minimum re-fetches, legend per year, rendered West map checked visually.
- Burn scars inside rainfall areas + brighter style: `burnscars` 19/19 (a SoCal rainfall box keeps exactly Palisades, Eaton, Hughes, Canyon, Kenneth, Hurst for 2025; Map Studio option; Today's Risks flash-flooding map), `todayrisks` 10/10, map 34, regional 12, mapexport 12.

## 2026-11-30: model runs still being published
- Fixes "HRRR 14Z forecast hour 2 is not on AWS yet": `modelruns` 8/8 (in-progress run simulated by intercepting F02+), `models` 21/21, `gif` 10/10 (live AWS).
- Map Studio Play loop (whole run): `modelloop` 7/7 (13Z HRRR F00–F18, 19 frames, steps on its own, Pause keeps the hour, Apply keeps it), `models` and `modelruns` re-run.
- Alert text panel: `alerttext` 14/14 (long-fused and short-fused NWS wording, both looks, fields, Text from, off), alerts 13, regional 12, todayrisks 10.
- Smooth model loading: `modelloop` 9/9 (every animation frame watched during an hour step: all 68 patches visible throughout, old → old+new → new), `models` 21, `gif` 10.
- Model display quality (smoothing, 10 dBZ radar start, patch overlap, edge feather, WebP 0.98, full color, white labels): before/after renders checked; `models` 21, `modelloop` 9, `gif` 10, `regional` 12.
- Hour-to-hour transitions: `modelloop` 11/11 (map crossfade: old hour fades to 0 with a transition, Play fade = 75% of speed), `gif` 13/13 (3 hours + 2 blends each = 7 frames, 300/220/220 ms timing, blend frames lie between the hours).

## Phase 4: Live Map, Producer Deck, OBS map output (2026-12-01)
Local Supabase stack (CLI 2.122.1) with all migrations including `20261201202448` / `20261201202621`, headless Chromium (software WebGL), real public data (MRMS via Sentinel's CDN, NEXRAD Level 3 from the Unidata bucket, NWS, NIFC).
- `tests/livemap-unit.test.mjs`: 37 passed, 0 failed (state schema, Sentinel wire round-trip, shared-clock frame timing, annotations, action validation, macros, live-mode guard, default profiles, import validation).
- `tests/cloud/livemap.test.mjs`: 73 passed, 0 failed. Found and fixed while writing it: a preview save created the map row with an empty live state at version 0, which `bc_map_output_state` handed to OBS outputs (Sentinel's output would have drawn a default map instead of standing by).
- `tests/cloud/livemap.e2e.mjs`: 62 passed, 0 failed (Studio A → Deck C → OBS output B at 1920×1080 and 3840×2160; Take Live reached the output in ~0.1 s locally). Found and fixed: the output's standby card stayed visible after Take Live (CSS `display:flex` overrode `hidden` on the output page).
- Existing cloud suites: `backend` 114/114 (115 on a fresh DB: one check runs only with a single admin; the per-token rate-limit check is a fixed-window timing flake that passed on re-run), `map` 41/41, `relay` 14/14, `live.e2e` 63/63, `reporters.e2e` 11/11 (the last two updated for `#/live/<id>/graphics`). `controlcenter.e2e` needs a Sentinel dev server and was not run.
- `run-all.sh` (27 suites): all pass except `tabs` (CAL FIRE CORS on a local server, no Netlify proxy), `modelruns` (live HRRR run-picker labelling) and `animate` (GIF stage timeout); each fails the same way on the pre-change commit `4461400`. `modelloop` timed out once and passed 14/14 on re-run.
- Not validated in OBS itself.
