# Produce a broadcast with a link and a passcode

Anyone you trust can produce one NWTT broadcast from a browser, with no Graphics Studio account. Send them a link and a passcode.

## For the producer who sends the link
1. Open the session: **Live Map** tab → the session → **Producer link…** (it is also in the Producer Deck's **More ▾** menu and in the graphics console).
2. Type who it is for. Leave the passcode blank to get 6 random digits, or type your own. Choose how long it works (4 hours to 3 days) and how many people can use it.
3. Click **Make link**. The link and passcode are shown **only once**. **Copy both as a message** gives you text ready to paste. It is safer to send the passcode another way (for example, text the link and say the passcode on the phone).

The same window lists every link for the session and who is using it (and who has control). **Remove** takes one person off at once. **Turn off** stops the link for everyone. If a guest had control, control is freed. Nothing on air changes.

## For the person who gets the link
1. Open the link in **Chrome or Edge** (on a laptop or tablet).
2. Type the passcode and your name, then click **Join broadcast**.
3. You are in the **Producer Deck**. Click **Take control**, then run the show:
   - **live map**: buttons, the preview map, **Take Live**;
   - **OBS**: scene buttons (red = on air; in Studio Mode a click sets the preview and **TAKE** cuts);
   - **graphics**: **+ From library** → Preview → **Take Live** / **Clear**;
   - **Talkback**: talk to the crew.

Reloading the page keeps you in. You stay in until the link is turned off, it expires, or the session ends.

## What a guest can and cannot do
| Can | Cannot |
|---|---|
| Take and release control of **this** session | See other sessions, the team list (emails) or the audit log |
| Run the live map (preview, Take Live, lock) | End the session, add members or give control to someone else |
| Switch OBS scenes and show / hide sources | Make OBS links, build or remove OBS scenes, create OBS outputs |
| Preview, take live and clear graphics from the shared library | Upload graphics that are not in the shared library, or edit projects, templates or presets |
| Use talkback (shown to the crew as "Name (guest)") | Make more producer links or manage field reporters |

Every action is logged with the guest's name. The link code is 128-bit random, and the server stores only hashes of it and of the passcode. After 25 wrong passcodes the link turns itself off.

## Host links: put someone on camera
A **host link** is for the people on camera (a co-host, a guest expert). It works the same way: a link plus a passcode, no account and no app.

**For the producer:** in **Producer link…**, choose **Host (on camera)**, type who it is for and click **Make link**. Send the link and passcode. The list marks it **HOST** and shows each host and when the relay last saw their camera.

**For the host:**
1. Open the link in **Chrome or Edge** on a computer with a camera (Safari on a Mac also works). Wear headphones.
2. Type the passcode and your name, then click **Join**.
3. Allow the camera and microphone. Pick them, check the picture and the level meter, and choose 720p or 1080p.
4. Click **Go on camera**. The badge turns red (**ON CAMERA**) when the relay is receiving you. **Stop** turns your camera off.
5. Click **Join talkback** on the same page to talk with the crew.

Keep the tab open and in front while you are on. A host can't control anything: no map, no OBS, no graphics.

**How the camera gets into OBS:** the page sends the camera to the NWTT relay over WebRTC, using a stream key the browser makes itself (Graphics Studio stores only its hash). The session's OBS dock adds a hidden **Host · <name>** Media Source in an **NWTT Hosts** scene (or a scene with "host" in its name) on its **Field reporter sources** card, after the broadcaster clicks **Add to OBS**. Producers then put the host on air from that scene or with **Put on air** in the Deck's Field reporters panel, where hosts show as **Host · <name>**. Only that session's OBS computers and panels see its hosts.

**Ending it:** **Remove** turns off one host's camera key, and **Turn off** does it for everyone on the link. Their page stops the camera within about 15 seconds. The key also stops working when the link expires or the session ends. Hosts are not field reporters and never appear in **Reporters…**.

There is no program return video on the host page. OBS sends one output, to the stream, so hosts follow the show on talkback.

## Administrator: switch it on (once)
Producer and host links use Supabase **anonymous sign-ins**. In the Supabase dashboard for `nwtt-graphics`, go to **Authentication → Sign In / Providers** and turn on **Allow new users to sign up** and **Allow anonymous sign-ins**. Until then, the passcode page says producer links are not switched on.

Turning on sign-ups is safe here: a new account, anonymous or not, sees nothing until an administrator gives it a role or it redeems a producer link. Anonymous sign-ins never appear under Pending approval.
