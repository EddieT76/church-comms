# Church Comms

Self-hosted walkie-talkie for phones on the same Wi-Fi. Open a browser, join a channel, hold to talk. No cloud, no accounts.

Designed to run on a Raspberry Pi (3B+ and up) at an event.

## Features

- Multiple phones in one channel (mesh WebRTC, audio only)
- Push-to-talk (default) so a hall of phones does not feed back
- Optional open mic
- On-device noise filter (RNNoise) plus speech EQ / compressor
- HTTPS with a generated self-signed certificate
- QR code on the landing page

## Requirements

- Node.js 18+ (or use `install-node.sh` on a Pi with no sudo)
- OpenSSL (for the TLS cert)
- Phones must use **https://** and allow the microphone

## Quick start

```bash
npm install --omit=dev
node scripts/gen-cert.js
node server.js
```

Then open `https://<this-machine-ip>:8443` on a phone. First visit: accept the certificate warning, then allow the mic.

On a Raspberry Pi as an unprivileged user:

```bash
./install-node.sh
npm install --omit=dev
node scripts/gen-cert.js
./start.sh
```

`church-comms.service` is a `systemd --user` unit example.

## License

MIT — see [LICENSE](LICENSE).

RNNoise WASM is from [@jitsi/rnnoise-wasm](https://github.com/jitsi/rnnoise-wasm) (Apache-2.0).
