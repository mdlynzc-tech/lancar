# Spec 05: "How the data travels" (the 5G view) and a link what-if

Prompt spec given to WorkBuddy. Scope: **only the new files listed below**. Do not edit any existing file. Do not run git commands. Do not start a browser, a web server or DevTools: test the pure functions with `node`; I check the rendering myself.

## Why this exists

The judges score how well the team explains the information flow, why timely and mobile connectivity matters, and where 5G fits, and they require simulated parts to be labelled. Today the dashboard shows none of that. This tab makes it visible and honest: which hops are simulated, which are real, how small and how frequent the data is, and what happens to the crew alert when the link is slow.

Nothing here may claim a measured 5G result. The 5G leg is simulated. The only real network leg is the push alert to a phone (over the public internet and the phone's own mobile data).

## Ground rules

- Plain HTML, CSS and JavaScript. No build step, no framework, no CDN, no chart library, no external fonts. Drawings are hand-written inline SVG.
- Classic `<script>` files, one global each; each also loads in node (when `window` is undefined, attach to `globalThis`). The DOM is touched only inside `mount`.
- Reuse the CSS variables and the classes `.panel`, `.note`, `.tag`, `.tag-sim`, `.btn`, `.pill` from `web/css/app.css`. New rules go in `web/css/net.css`, every selector prefixed `.nt-`.
- Look: light, calm, plain. System font, one accent colour, thin borders, tabular figures. No gradients, no glow, no emoji, no exclamation marks, no marketing words. Short sentences a shop manager and a telco engineer would both accept.

## Files to create

```
web/js/link.js        window.LancarLink   the link model (pure, no DOM)
web/js/net.js         window.LancarNet    the tab
web/css/net.css
web/tests/check-net.js
```

## `link.js`: a link between the shop and Lancar

Models the hop from the shop's gateway to Lancar. Every zone-state message goes through it; it may delay or drop messages. Deterministic for a given seed.

```js
const link = LancarLink.create({ seed, deliver });   // deliver(msg) is called for each message that arrives, in order
link.set({ delay_s, jitter_s, loss, outage_every_s, outage_len_s });  // all optional, see presets
link.send(msg, nowS);     // nowS = simulated seconds; call once per message
link.tick(nowS);          // delivers every queued message that is due; call after send
link.config();            // the current settings
link.stats();             // { sent, delivered, dropped, queued, avg_delay_s, max_delay_s, last_delay_s, in_outage }
LancarLink.PRESETS        // { lane: {...}, shared: {...} }
```

- `delay_s` fixed delay; `jitter_s` adds a uniform 0..jitter_s; `loss` is the chance (0–1) a message is dropped; every `outage_every_s` the link is down for `outage_len_s` and messages sent while it is down are dropped. Messages never arrive out of order (a later message waits for an earlier one).
- Random numbers come from a small seeded generator inside the file (mulberry32). No `Math.random`.
- Presets, both labelled as assumptions in the UI, never as measurements:
  - `lane`: `{ delay_s: 0.05, jitter_s: 0.05, loss: 0, outage_every_s: 0, outage_len_s: 0 }` ("Own 5G lane")
  - `shared`: `{ delay_s: 4, jitter_s: 12, loss: 0.15, outage_every_s: 600, outage_len_s: 90 }` ("Shared Wi-Fi at a busy hour")
- `stats()` averages are over delivered messages since the last `set`.

## `net.js`: the tab

`LancarNet.mount(root, { bus, link })`. `bus.subscribe(name, fn)` gives: `"zone-state"` (the message, after the link, 30 a second at normal speed: never rebuild the DOM per message, redraw at most 4 times a second), `"alert"` (an alert was sent: `{id,type,zone,to,why,t}`), `"alert-timing"` (`{id, seen_s, response_s, via}` in real seconds; `seen_s` is null when no real phone reported it; `via` is `"phone"` or `"screen"`). `link` may be missing (then the what-if block is not shown).

Top to bottom:

1. **Heading** "How the data travels" and one sentence: "Counts and sensor readings leave the shop as small messages. No video and no faces leave the shop."

2. **The path**, an SVG row of six boxes joined by arrows, each with a small label `simulated` (class `tag tag-sim`) or `real`:
   - "Camera and sensors" (people counts, dirty tables, temperature, air-conditioning power) · simulated
   - "5G IoT gateway in the shop" (one SIM, no cabling) · simulated
   - "5G network, own lane" (separate from the mall's Wi-Fi) · simulated
   - "Lancar" (rules, forecast, energy) · this page
   - "Push service" (ntfy.sh, over the internet) · real
   - "Crew phone or watch" (on mobile data, anywhere on the floor) · real once a phone is linked
   A second, thinner arrow runs back from the crew phone to Lancar labelled "On it". Below 900 px wide the boxes stack vertically.

3. **Live numbers**, a small table that updates:
   - messages received (count), one every 2 simulated seconds
   - size of one message in bytes (length of its JSON) and the data rate that implies in a real shop: `bytes * 8 / 2` bits per second, shown as kbit/s with one decimal, and the sentence "A sensor-class 5G link (RedCap) is enough; this is not a video stream."
   - link delay now (from `link.stats()`), messages dropped
   - last alert: "reached the phone in 0.5 s · answered in 6.2 s · over a real phone" or "answered on screen in 3.1 s"; "No alert yet" before the first.
   Pure helper to export and test: `LancarNet.rate(msg)` → `{ bytes, kbps }`.

4. **Where 5G fits**, a four-row table (Link · What travels · How often · What it needs · 5G feature):
   - Sensors to gateway · counts, temperature, power · every 2 s · low power, many devices · RedCap devices
   - Gateway to Lancar · one small message · every 2 s · steady, not shared with shoppers · a slice or private APN keeps shop traffic apart from public traffic
   - Lancar to crew · an alert · a few an hour · seconds, anywhere on the floor · mobile push, no shop Wi-Fi needed
   - New outlet · the whole kit · once · no IT cabling · a SIM and a gateway: set up in a day
   Under it, in muted text: "The 5G legs are simulated in this demo. The alert to the phone is real."

5. **What if the link is slow?** (only when `link` is given). Two preset buttons, "Own 5G lane" and "Shared Wi-Fi at a busy hour", plus three sliders: delay 0–30 s, loss 0–30 %, outage length 0–180 s (every 10 minutes). Moving anything calls `link.set`. A line states "These numbers are assumptions you can change, not measurements." A readout shows average delay, dropped share, and "Lancar is seeing the shop as it was 14 s ago" (from `last_delay_s`). One sentence explains the consequence: "A late or missing message means the alert goes out late, and customers stand for longer."

## `check-net.js`

Node only. Checks: with the `lane` preset 1,000 messages all arrive, in order, average delay under 0.2 s; with `shared` some are dropped (between 5 % and 40 %), none arrive out of order, and average delay is over 4 s; an outage drops everything sent inside it; the same seed gives the same result twice; `set` resets the averages; `LancarNet.rate` on a sample message gives its JSON byte length and `bytes * 4 / 1000` kbit/s; both scripts load with no `window` and no `document`. Prints `ALL CHECKS PASSED` and exits 0.

## Acceptance checks

1. `node web/tests/check-net.js` prints `ALL CHECKS PASSED`.
2. No file outside the list is created or changed.
3. The words "simulated" and "real" each appear in the path drawing; no sentence claims a measured 5G speed or latency.
