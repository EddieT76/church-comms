import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "certs");
fs.mkdirSync(dir, { recursive: true });

const ips = new Set(["127.0.0.1"]);
const dns = new Set(["localhost"]);

for (const addrs of Object.values(os.networkInterfaces())) {
  for (const a of addrs || []) {
    if (a.family === "IPv4" && !a.internal) ips.add(a.address);
  }
}

if (os.hostname()) dns.add(os.hostname());

const san = [
  ...[...dns].map((d) => `DNS:${d}`),
  ...[...ips].map((ip) => `IP:${ip}`),
].join(",");

const key = path.join(dir, "key.pem");
const crt = path.join(dir, "cert.pem");
const conf = path.join(dir, "openssl.cnf");

fs.writeFileSync(
  conf,
  `[req]
distinguished_name = req
prompt = no
[req]
CN = web-intercom
[ext]
subjectAltName = ${san}
basicConstraints = CA:false
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
`
);

execSync(
  `openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 825 ` +
    `-subj "/CN=web-intercom" ` +
    `-keyout ${JSON.stringify(key)} -out ${JSON.stringify(crt)} ` +
    `-addext "subjectAltName=${san}" ` +
    `-addext "basicConstraints=CA:false" ` +
    `-addext "keyUsage=digitalSignature,keyEncipherment" ` +
    `-addext "extendedKeyUsage=serverAuth"`,
  { stdio: "inherit" }
);

fs.writeFileSync(
  path.join(dir, "sans.json"),
  JSON.stringify({ dns: [...dns], ips: [...ips], san }, null, 2)
);

console.log("Wrote", crt);
console.log("SAN:", san);
