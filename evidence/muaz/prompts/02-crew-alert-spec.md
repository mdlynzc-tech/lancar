# Spec 02: the real crew alert (push, crew page, QR code)

Prompt spec given to WorkBuddy. Scope: **only the new files listed below**. Do not edit any existing file (someone else is editing `sim.js`, `dashboard.js`, `app.js`, `index.html`, `app.css` right now).

## Ground rules

- Plain HTML, CSS and JavaScript. No build step, no framework, no CDN, no external fonts, no npm packages.
- Classic `<script>` files, one global each: `window.LancarQr`, `window.LancarPush`.
- Relative paths only (the site is served at `/lancar/web/` on GitHub Pages).
- Test with `node` only. Do not start a browser, a web server or DevTools. Do not run git commands.
- Never write a real topic name into any file. Topics are made at run time.

## Files to create

```
web/js/qr.js            QR code encoder, no dependencies
web/js/push.js          publish and subscribe over ntfy.sh
web/crew.html           the crew phone page (opened by scanning the QR code)
web/css/crew.css        styles for crew.html
web/tests/check-qr.js   node checks for qr.js
web/tests/check-push.js node checks for push.js (with a fake fetch and a fake EventSource)
```

## `qr.js`

`LancarQr.encode(text)` returns `{ size, modules }` where `modules` is an array of `size` rows, each an array of `size` booleans (true = dark). Byte mode (UTF-8), error correction level M, versions 1 to 10, picks the smallest version that fits, tries all 8 masks and keeps the one with the lowest penalty score. Throws if the text is too long.

`LancarQr.toSvg(text, { scale, margin })` returns an SVG string (default margin 4 modules, dark `#111`, light `#fff`, one `<path>` for all dark modules).

It must also load in node: when `window` is undefined, attach to `globalThis`.

`check-qr.js` must check, at least: size is `17 + 4 * version`; the three finder patterns and the timing patterns are in place; the format information bits decode (BCH) to level M and the chosen mask; a 20-character and a 120-character URL both encode; the same text always gives the same matrix. It writes `web/tests/out/qr-sample.svg` for `https://mmuazhr.github.io/lancar/web/crew.html?t=lancar-test-0000` so a person can scan it.

## `push.js`

Uses the public ntfy.sh service. One alert topic and one acknowledgement topic per visitor.

```js
const push = LancarPush.create({ base: "https://ntfy.sh", topic, crewUrl });
push.topic            // e.g. "lancar-3f9a…"
push.ackTopic         // topic + "-ack"
push.sendAlert(alert) // alert is the shape of contract/alert.json; returns a Promise of { ok, sent_ms }
push.sendAck(ack)     // ack is the shape of contract/ack.json; status may be "seen" or "on_it"
push.onAlert(fn)      // fn(alert, meta) for every alert that arrives on the alert topic
push.onAck(fn)        // fn(ack, meta) for every message on the acknowledgement topic
push.status()         // "idle" | "connecting" | "open" | "error"
push.onStatus(fn)
push.close()
LancarPush.randomTopic()   // "lancar-" + 20 random characters [a-z0-9] from crypto.getRandomValues
```

- **Publish** with `fetch(base, { method: "POST", body: JSON.stringify({...}) })` (ntfy JSON publishing). For an alert: `topic`, `title` ("Clear tables · Seating A"), `message` (the alert's `why` plus "For Dina. Simulated demo."), `priority: 4`, `tags: ["bell"]`, `click` (the crew page URL with `?t=<topic>&a=<alert id>`), and one action button: `{ action: "http", label: "On it", method: "POST", url: base + "/" + ackTopic, body: JSON string of { id, by, status: "on_it" }, clear: true }`. The full alert JSON also travels inside the message so the crew page can read it: put it after the human text on a new line as `#lancar:` followed by the JSON.
- **Subscribe** with `new EventSource(base + "/" + topic + "/sse")`. Each event's `data` is JSON; use only those with `event === "message"`. Parse alerts from the `#lancar:` line. Acknowledgements are JSON in `message`; ignore anything that does not parse or has no `id`. Fill a missing `t` from the message's `time` (seconds since 1970) as ISO with +08:00.
- Reconnect by itself after an error (EventSource already retries; report `status()`). Never throw from a network failure: `sendAlert` resolves `{ ok: false, error }`.
- `meta` carries `{ received_ms: Date.now(), ntfy_time_s, id }`.

`check-push.js` uses a fake `fetch` and a fake `EventSource` to check the published JSON (topic, action URL, click URL, embedded alert), the parsing of incoming alerts and acknowledgements, that bad messages are ignored, and that a failed fetch gives `{ ok: false }`.

## `crew.html`

The page a crew member (or a judge) opens on a phone by scanning the QR code. Reads `?t=<topic>` from the URL. Loads only `js/push.js` and `css/crew.css`.

- Header: "Lancar crew" and a connection dot with the words connected / reconnecting. A small line: "Simulated coffee shop. Alerts come from the demo screen."
- With no `t` in the URL: one sentence telling the person to scan the code on the demo screen. Nothing else.
- When an alert arrives: send an acknowledgement with `status: "seen"` straight away, vibrate if the phone allows it (`navigator.vibrate`), and show a card: what to do ("Clear tables"), where ("Seating A"), why, who it is for, how many seconds ago it was sent (counting up), and one large **On it** button (at least 64 px tall, thumb reachable at the bottom of the screen).
- Pressing **On it** sends the acknowledgement with `status: "on_it"` and `by` = the alert's `to`, then the card shows "On it · 4.2 s" (time from arrival to press) and moves to a short history list (newest first, five at most).
- If `?a=<alert id>` is in the URL and that alert has not been seen in this page yet, show a card for it anyway with the words "Opened from a notification" so the button still works when the page was opened by tapping a push notification. In that case `to`, `zone` and `why` may be unknown: show the id only.
- Works on a 360 px wide screen, large type, high contrast, no scrolling needed for one alert. System font, one accent colour (`#1f5fbf`), no gradients, no glow, no emoji.

## Acceptance checks

1. `node web/tests/check-qr.js` and `node web/tests/check-push.js` both print `ALL CHECKS PASSED` and exit 0.
2. No file outside the list above is created or changed.
3. No topic name, key or token appears in any file.
