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

## Administrator: switch it on (once)
Producer links use Supabase **anonymous sign-ins**. In the Supabase dashboard for `nwtt-graphics`, go to **Authentication → Sign In / Providers** and turn on **Allow new users to sign up** and **Allow anonymous sign-ins**. Until then, the passcode page says producer links are not switched on.

Turning on sign-ups is safe here: a new account, anonymous or not, sees nothing until an administrator gives it a role or it redeems a producer link. Anonymous sign-ins never appear under Pending approval.
