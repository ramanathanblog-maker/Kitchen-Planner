// The age v1 file format with a passphrase ("scrypt recipient"), in plain Node
// crypto — no dependency. The `age` command line only reads passphrases from a
// terminal, but the app must take PK's passphrase from a browser form to unwrap
// the backup key (docs/HOMELAB_BACKUP_PATTERN.md §5–6). Files written here open
// with plain `age -d` (it asks for the passphrase), and files from `age -p`
// open here; test/backup-inapp.test.js checks both ways against the real CLI.
//
// Spec: https://age-encryption.org/v1 —
//   header:  "age-encryption.org/v1\n"
//            "-> scrypt <salt, b64> <log2 N>\n" <wrapped file key, b64>\n
//            "--- <HMAC, b64>\n"
//   payload: 16-byte nonce || STREAM (ChaCha20-Poly1305, 64 KiB chunks)
// Base64 is standard alphabet without padding.
const crypto = require('node:crypto');

const VERSION_LINE = 'age-encryption.org/v1';
const CHUNK = 64 * 1024;
const DEFAULT_LOG_N = 18; // what `age -p` uses
const MAX_LOG_N = 22;

const b64 = (buf) => buf.toString('base64').replace(/=+$/, '');
const unb64 = (s) => {
  if (!/^[A-Za-z0-9+/]*$/.test(s)) throw new Error('bad base64');
  return Buffer.from(s, 'base64');
};

function hkdf(ikm, salt, info) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), 32));
}

function aead(key, nonce, data, decrypt) {
  if (decrypt) {
    if (data.length < 16) throw new Error('ciphertext too short');
    const d = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    d.setAuthTag(data.subarray(data.length - 16));
    return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  }
  const c = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  return Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
}

// scrypt runs on libuv's thread pool (crypto.scrypt), so a passphrase check
// never freezes the web server for the second or so it takes (review 2026-12-16).
function scryptKey(passphrase, salt, logN) {
  const N = 2 ** logN;
  return new Promise((resolve, reject) => {
    crypto.scrypt(Buffer.from(passphrase, 'utf8'), Buffer.concat([Buffer.from('age-encryption.org/v1/scrypt'), salt]), 32, {
      // scrypt needs 128·N·r bytes (256 MB at age's default N = 2^18)
      N, r: 8, p: 1, maxmem: 128 * N * 8 + 32 * 1024 * 1024,
    }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function streamNonce(counter, last) {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(BigInt(counter), 3); // 11-byte big-endian counter (top bytes stay 0)
  n[11] = last ? 1 : 0;
  return n;
}

async function encryptWithPassphrase(plaintext, passphrase, { logN = DEFAULT_LOG_N } = {}) {
  if (typeof passphrase !== 'string' || !passphrase) throw new Error('passphrase required');
  const fileKey = crypto.randomBytes(16);
  const salt = crypto.randomBytes(16);
  const wrapped = aead(await scryptKey(passphrase, salt, logN), Buffer.alloc(12), fileKey, false);
  let header = `${VERSION_LINE}\n-> scrypt ${b64(salt)} ${logN}\n${b64(wrapped)}\n---`;
  const mac = crypto.createHmac('sha256', hkdf(fileKey, Buffer.alloc(0), 'header')).update(header).digest();
  header += ` ${b64(mac)}\n`;
  const nonce = crypto.randomBytes(16);
  const payloadKey = hkdf(fileKey, nonce, 'payload');
  const chunks = [];
  const data = Buffer.from(plaintext);
  const count = Math.max(1, Math.ceil(data.length / CHUNK));
  for (let i = 0; i < count; i += 1) {
    chunks.push(aead(payloadKey, streamNonce(i, i === count - 1), data.subarray(i * CHUNK, (i + 1) * CHUNK), false));
  }
  return Buffer.concat([Buffer.from(header), nonce, ...chunks]);
}

class WrongPassphraseError extends Error {}

async function decryptWithPassphrase(file, passphrase) {
  const buf = Buffer.from(file);
  // header: lines up to and including "--- <mac>\n"
  const text = buf.toString('latin1');
  const end = text.indexOf('\n---');
  if (!text.startsWith(`${VERSION_LINE}\n`) || end < 0) throw new Error('not an age file');
  const macLineEnd = text.indexOf('\n', end + 1);
  if (macLineEnd < 0) throw new Error('truncated age header');
  const lines = text.slice(VERSION_LINE.length + 1, end).split('\n');
  const stanza = lines[0].split(' ');
  if (stanza[0] !== '->' || stanza[1] !== 'scrypt' || stanza.length !== 4) throw new Error('this file is not passphrase-encrypted');
  if (lines.length !== 2) throw new Error('a passphrase file must have exactly one recipient');
  const salt = unb64(stanza[2]);
  const logN = Number(stanza[3]);
  if (salt.length !== 16 || !/^[1-9][0-9]?$/.test(stanza[3]) || logN > MAX_LOG_N) throw new Error('bad scrypt parameters');
  const wrapped = unb64(lines[1]);
  // Only an authentication failure of the wrapped key means "wrong passphrase";
  // anything else (e.g. scrypt out of memory) must surface as itself.
  const wrapKey = await scryptKey(passphrase, salt, logN);
  let fileKey;
  try {
    fileKey = aead(wrapKey, Buffer.alloc(12), wrapped, true);
  } catch (e) {
    throw new WrongPassphraseError('wrong passphrase');
  }
  const macLine = text.slice(end + 1, macLineEnd); // "--- xxx"
  const headerForMac = text.slice(0, end + 4); // through "---"
  const want = crypto.createHmac('sha256', hkdf(fileKey, Buffer.alloc(0), 'header')).update(headerForMac).digest();
  const got = unb64(macLine.slice(4));
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new Error('age header MAC mismatch');
  const body = buf.subarray(macLineEnd + 1);
  const nonce = body.subarray(0, 16);
  const payloadKey = hkdf(fileKey, nonce, 'payload');
  const ct = body.subarray(16);
  const size = CHUNK + 16;
  const count = Math.max(1, Math.ceil(ct.length / size));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(aead(payloadKey, streamNonce(i, i === count - 1), ct.subarray(i * size, (i + 1) * size), true));
  }
  return Buffer.concat(out);
}

module.exports = { encryptWithPassphrase, decryptWithPassphrase, WrongPassphraseError };
