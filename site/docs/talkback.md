# Crew talkback and scanner audio

Talkback lets the people working a broadcast talk to each other in their headphones: producer, broadcaster, graphics and field reporters. Scanner audio plays in the same earpiece. **None of it is sent to the stream.** The OBS output pages never load talkback.

## Who can use it
Anyone with a Graphics Studio account who can see the session: administrators and producers, plus anyone the producer has added to the session (field reporters can be added as **viewer**). Talkback closes when the session ends.

## Where to open it
| Where | How |
|---|---|
| Live Map Studio | **Talkback** button in the session header |
| Graphics console | **Control and session** → **Talkback** |
| Producer Deck | **Talkback** button in the top bar |
| Phone or any other computer | the crew link `/talk/<session>`, from **Copy crew link** in the talkback panel |

A field reporter streaming from Larix can open the crew link on a second device (or on the same phone, if the phone lets two apps use the mic). Phones may stop audio when the screen locks, so keep the page open with the screen on.

## Talking
1. Choose what this device is: **My microphone (crew talkback)** or **A scanner radio plugged into this computer**. You can also set the name shown to others (for example `Field 2`).
2. **Join talkback**. Allow the microphone when the browser asks.
3. **Hold to talk**: hold the big button, or hold the push-to-talk key (default <code>`</code>, changeable under **Devices and push-to-talk key**). **Lock talk on** keeps your mic open hands-free.
4. **To**: talk to everyone, or pick one person for a private word. Others see "talking to someone else" and hear nothing.

The crew list shows who is linked, who is talking, and whether they are talking to you. **Mute** silences a person for you only.

## Scanner audio
- **Stream scanners**: a list of https audio streams shared by the team (any stream a browser can play, for example your own Icecast, rdio-scanner or SDRTrunk stream). Producers and administrators add them with **+ Add scanner stream**. Each person switches the streams they want **On**. Only add feeds NWTT is allowed to listen to under the provider's terms. Plain `http://` streams cannot play on this site.
- **Web player pages**: a provider's listen page (for example a Broadcastify feed's pop-out page, `https://www.broadcastify.com/listen/feed/popout.php?feedId=…`) is not an audio stream. Add it the same way; it shows as **web player** with an **Open player** button that opens it in its own window. It plays through the computer's default output, so the talkback's scanner volume, dipping and earpiece choice do not apply to it; set the system output to your headphones.
- **Scanner radios**: plug a scanner radio (or a USB audio interface) into a computer, open the talkback, choose **A scanner radio plugged into this computer**, pick that input under **Microphone / line-in**, and join. It sends that input to everyone, always on, with the browser's voice processing turned off. It does not play crew audio.
- **Share a scanner input from your own computer**: while you are on the talkback as crew, open **Share a scanner input from this computer**, pick the input that carries the scanner (for example **BlackHole 2ch** on a Mac, **CABLE Output** for VB-Cable on Windows), give it a name and press **Start sharing**. Your computer then sends your mic as crew *and* that input as an always-on scanner, so one computer can do both. The talkback refuses to start if the input is your talkback microphone, or if your earpiece plays into that same input (the crew would hear themselves): pick your headphones under **Earpiece (output)** first. See *One computer, Mac + BlackHole* below.
- **Connection status**: each scanner shows its state. A stream: **Connected · 12 min** (audio is arriving), **Connecting…**, **Buffering…**, **Reconnecting…** (it dropped; the talkback reconnects on its own, also when no audio has arrived for 20 s) or **No audio, retrying** (nothing playable at that address). A scanner radio: **Connected** or **Connecting…**. A web player: **Player open** or **Player closed** (whether it is actually playing shows in its own window). The **Scanner audio** heading counts the sources connected for you.
- **Scanner volume** is separate from crew volume. **Dip while crew talks to me** lowers the scanner while someone is talking to you.

## One computer, Mac + BlackHole

Play a scanner (Broadcastify, an app) on your Mac and send it to the crew, while you talk on the same Mac. Use Chrome or Edge.

1. **Send the Mac's sound into BlackHole.** System Settings → Sound → Output: **BlackHole 2ch**. Turn **Alert volume** all the way down, so notification dings don't go to the crew.
2. **Play the scanner** in a browser tab or app. You won't hear it from the Mac anymore; you'll hear it through the talkback in step 6.
3. **Open the talkback**: **Talkback** in Live Map Studio, the graphics console or the Producer Deck, or the crew link `/talk/<session>`. Choose **My microphone (crew talkback)**, enter your name and press **Join talkback**. Allow the microphone.
4. **Pick your headphones**: open **Devices and push-to-talk key**. **Microphone / line-in**: your real microphone (not BlackHole). **Earpiece (output)**: your headphones (not Default, which is now BlackHole).
5. **Share the scanner**: open **Share a scanner input from this computer**. Input: **BlackHole 2ch**. Name: e.g. `Scanner – Sonoma dispatch`. Press **Start sharing**. It shows **Sharing · N linked**.
6. **Listen**: your scanner appears under **Scanner audio** like everyone else's. Set its volume there; it dips while someone talks to you.

When you're done: **Stop sharing**, leave the talkback, and set System Settings → Sound → Output back to your speakers or headphones.

**If this Mac also runs OBS:** set OBS's **Desktop Audio** to a specific device, never **Default** (Default is now BlackHole, so the scanner would go on air), and never to the device you picked as the talkback earpiece. If your talkback microphone is also your on-air microphone, whatever you say on push-to-talk is on the stream unless you mute it in OBS.

Keep the Mac awake (System Settings → Lock Screen, or `caffeinate -d` in Terminal) and keep the talkback page open: closing it stops the scanner for everyone. Only share feeds NWTT is allowed to pass on under the provider's terms (Broadcastify has rules about rebroadcasting its feeds).

## Keep it off air
- Wear headphones.
- If OBS captures this computer's desktop audio, choose an **Earpiece (output)** that OBS does not capture (Chrome and Edge; other browsers use the system output). Otherwise the talkback would end up in the stream.

## How it works
Audio goes directly between browsers over WebRTC; every connected person has a link to every other one, which suits crews of up to about 8–10 people. The Supabase project only keeps who is connected and passes the connection handshake (deleted after 5 minutes); audio is never stored. Strict networks (some hotel or venue Wi-Fi, some corporate firewalls) can block direct links. If someone stays on "connecting…", add a TURN server under `talkback.iceServers` in `config.json` (for example `[{"urls": ["turn:turn.example.org:3478"], "username": "…", "credential": "…"}]`). Everything in `config.json` is public, so use a TURN service with short-lived or restricted credentials.
