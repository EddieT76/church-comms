# Church Comms

Self-hosted **walkie-talkie** for phones on the same Wi-Fi. Open a browser, join a channel, hold to talk. No cloud, no accounts, no app store.

It is meant to sit on a **Raspberry Pi (3B+ or newer)** at an event. A desk machine or the Pi’s own HDMI screen can watch who is on and who is talking.

**Repository:** [github.com/EddieT76/church-comms](https://github.com/EddieT76/church-comms)  
**License:** MIT ([LICENSE](LICENSE)) — third-party notices in [NOTICE](NOTICE) and [THIRD_PARTY.md](THIRD_PARTY.md)

---

## What you get

| Role | URL | What it does |
|---|---|---|
| Phone | `https://<pi-ip>:8443/` | Join a channel, push-to-talk, optional noise filter |
| Desk (browser) | `https://<pi-ip>:8443/mod` | Live roster, who’s talking, listen-in, kick |
| Desk (Pi screen) | `desk-monitor.py` | Same roster + QR, no browser required (GTK 3) |

- Several phones per channel (audio-only WebRTC mesh, default max 8)
- **Push-to-talk** by default so a hall of speakerphones does not feed back
- Optional open mic
- On-device **RNNoise** filter (hall / crowd), plus a speech high-pass and compressor
- HTTPS with a generated self-signed certificate
- QR code on the phone page and the desk

---

## Requirements

- **Node.js 18+** (or `install-node.sh` on a Pi with no `sudo`)
- **OpenSSL** (certificate)
- Phones must use **https://** and allow the microphone
- Same Wi-Fi (or Ethernet + Wi-Fi AP) as the Pi
- Optional: GTK 3 + PyGObject for the HDMI desk window (already on Raspberry Pi OS desktop)

---

## Quick start

```bash
git clone https://github.com/EddieT76/church-comms.git
cd church-comms
npm install --omit=dev
node scripts/gen-cert.js
node server.js
```

On a phone, open `https://<this-machine-ip>:8443`.

First visit: accept the **certificate warning** (Android: Advanced → Proceed), then allow the mic.

### Raspberry Pi (unprivileged user)

```bash
./install-node.sh          # Node into ~/.local/node (no sudo)
npm install --omit=dev
node scripts/gen-cert.js
./start.sh
```

`church-comms.service` is a `systemd --user` unit. Copy it to `~/.config/systemd/user/` and `systemctl --user enable --now church-comms`.

`desk-monitor.desktop` can go in `~/.config/autostart/` so the HDMI roster opens at login.

Ports: **8443** HTTPS, **3080** HTTP (redirects to HTTPS).

---

## Using it at an event

1. Plug the Pi into venue Ethernet (or known Wi-Fi).
2. Find its address: `hostname -I`.
3. Phones join `https://<ip>:8443` — same **channel** name (default `event`).
4. Hold **Hold to talk**. Leave noise filter on in a loud room.
5. Operator: HDMI desk window, or `/mod` to listen.

The IP will change off your home LAN. Use the QR on the desk, not a remembered address.

---

## Layout

```
server.js                 Signaling + static HTTPS
public/                   Phone UI, desk UI, RNNoise worklet
public/vendor/            Vendored RNNoise WASM (see that README)
desk-monitor.py           GTK roster for the Pi screen
scripts/gen-cert.js       Self-signed cert with LAN IPs
licenses/                 Third-party license texts
```

---

## Credits and licenses

Church Comms code is **MIT**, copyright EddieT76.

Open-source work we use or ship:

- **RNNoise** — Jean-Marc Valin, Mozilla, Xiph.Org (BSD-3-Clause)
- **@jitsi/rnnoise-wasm** — Jitsi / 8x8 (Apache-2.0), vendored under `public/vendor/`
- **Express**, **Socket.IO**, **node-qrcode** — MIT
- **Node.js**, **OpenSSL**, **GTK 3** — runtime, not bundled

Full attributions, URLs, and license texts: **[THIRD_PARTY.md](THIRD_PARTY.md)** and **[NOTICE](NOTICE)**.

Please keep those files (and `licenses/`) when you fork or redistribute.
