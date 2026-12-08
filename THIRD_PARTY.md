# Third-party open source

Church Comms itself is **MIT** — see [LICENSE](LICENSE) and [NOTICE](NOTICE).

This file credits every open-source work we ship or depend on. Transitive npm packages are listed in `package-lock.json`; only **direct** runtime dependencies and **vendored** files are expanded here.

## Vendored in this repository

### RNNoise (noise suppression model)

| | |
|---|---|
| Purpose | Speech noise filter on each phone (AudioWorklet) |
| Authors | Jean-Marc Valin, Mozilla, Xiph.Org Foundation, Mark Borgerding |
| Source | https://gitlab.xiph.org/xiph/rnnoise |
| License | BSD-3-Clause |
| Text | [licenses/rnnoise-BSD-3-Clause.txt](licenses/rnnoise-BSD-3-Clause.txt) |

### @jitsi/rnnoise-wasm 0.2.1

| | |
|---|---|
| Purpose | Emscripten/WASM build of RNNoise, inlined in `public/vendor/rnnoise-sync.js` |
| Authors | Jitsi / 8x8, Inc. and contributors |
| Source | https://github.com/jitsi/rnnoise-wasm |
| npm | https://www.npmjs.com/package/@jitsi/rnnoise-wasm |
| License | Apache License 2.0 |
| Text | [licenses/jitsi-rnnoise-wasm-Apache-2.0.txt](licenses/jitsi-rnnoise-wasm-Apache-2.0.txt) |

That Apache file also records an earlier MIT notice from ESTOS GmbH and BlueJimp SARL, which upstream preserved.

## Direct npm dependencies (not copied into git)

Installed with `npm install`. All of these are MIT.

| Package | Use | Upstream | License |
|---|---|---|---|
| [express](https://github.com/expressjs/express) | HTTP(S) static files and JSON API | TJ Holowaychuk / StrongLoop / OpenJS Foundation | MIT |
| [socket.io](https://github.com/socketio/socket.io) | Signaling (rooms, kick, WebRTC offers) | Automattic / Socket.IO | MIT |
| [qrcode](https://github.com/soldair/node-qrcode) (`node-qrcode`) | Join-page QR codes | Ryan Day | MIT |
| [@jitsi/rnnoise-wasm](https://github.com/jitsi/rnnoise-wasm) | Same WASM as vendored above | Jitsi | Apache-2.0 |

The Socket.IO **browser client** is served at runtime from `node_modules/socket.io/client-dist` (MIT), not from `public/`.

## Runtime / OS (not bundled)

These are expected on the machine that runs the box. We do not ship their source.

| Work | Use | License (typical) |
|---|---|---|
| [Node.js](https://nodejs.org/) | JavaScript runtime | MIT |
| [OpenSSL](https://www.openssl.org/) | Self-signed TLS certs (`scripts/gen-cert.js`) | Apache-2.0 |
| [GTK 3](https://gtk.org/) | Optional Pi desk window (`desk-monitor.py`) | LGPL-2.1-or-later |
| [PyGObject](https://gitlab.gnome.org/GNOME/pygobject) | Python bindings for that window | LGPL-2.1-or-later |
| [Raspberry Pi OS](https://www.raspberrypi.com/software/) | Suggested host OS | Debian / various |
| WebRTC in the phone browser | Audio calls | Browser vendor (not redistributed) |

## What we did not copy

- No proprietary codecs, no Krisp, no cloud STUN account.
- Public STUN (`stun.l.google.com`) is optional; same-LAN calls work without it.

## How to regenerate the WASM vendor file

```bash
npm install --omit=dev
cp node_modules/@jitsi/rnnoise-wasm/dist/rnnoise-sync.js public/vendor/
```
