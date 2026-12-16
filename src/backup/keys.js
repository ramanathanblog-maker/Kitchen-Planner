// The backup key (docs/HOMELAB_BACKUP_PATTERN.md §5). The app keeps only:
//   data/config/backup-recipient.txt  the PUBLIC key — encrypts every bundle
//   data/config/restore-key.age       the private key, encrypted with PK's
//                                     passphrase (age's own passphrase format)
// and copies restore-key.age next to the bundles, so it travels to Supertower
// and OneDrive with them. The private key itself is never written to disk:
// it is generated (or pasted) into memory, wrapped, and dropped.
const fs = require('node:fs');
const path = require('node:path');
const { encryptWithPassphrase, decryptWithPassphrase } = require('./ageScrypt');
const { configDir, recipientFile, backupDir, run } = require('./bundle');

const MIN_PASSPHRASE = 16;
const IDENTITY_RE = /^AGE-SECRET-KEY-1[0-9A-Z]+$/m;

function restoreKeyFile() {
  return path.join(configDir(), 'restore-key.age');
}

function checkPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.trim().length < MIN_PASSPHRASE) {
    const e = new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters — e.g. five or six random words.`);
    e.status = 400;
    throw e;
  }
}

async function publicKeyFor(identity) {
  return (await run('age-keygen', ['-y'], { input: `${identity}\n`, stdout: true })).toString().trim();
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

// Old wrapped keys are never thrown away: a backup made with an older key
// stays openable with that key's file and the passphrase it had then. Kept as
// restore-key-<time>.age in config/ (so it is in every bundle) and next to
// the bundles (so it travels to Supertower and OneDrive).
function archiveCurrentKey() {
  const cur = restoreKeyFile();
  if (!fs.existsSync(cur)) return null;
  const name = `restore-key-${stamp()}.age`;
  fs.copyFileSync(cur, path.join(configDir(), name));
  fs.mkdirSync(backupDir(), { recursive: true });
  fs.copyFileSync(cur, path.join(backupDir(), name));
  return name;
}

function hasKey() {
  return fs.existsSync(restoreKeyFile());
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Three ways in (review 2026-12-16: changing the passphrase used to make a new
// key and silently orphan every older backup):
//   - no key yet: a new key pair is made (or existingIdentity is imported)
//   - a key exists, change the passphrase: currentPassphrase unwraps the SAME
//     key and it is wrapped again — every backup stays openable
//   - a key exists, newKey (only if the key may have leaked) or
//     existingIdentity: needs currentPassphrase too; the old wrapped key is
//     archived as restore-key-<time>.age, never deleted
async function setUpKey({ passphrase, currentPassphrase = null, existingIdentity = null, newKey = false }) {
  checkPassphrase(passphrase);
  let identity;
  let archived = null;
  if (hasKey()) {
    if (!currentPassphrase) throw badRequest('Enter the current passphrase first.');
    const current = await unwrapIdentity(currentPassphrase); // WrongPassphraseError → 403
    if (existingIdentity || newKey) {
      identity = existingIdentity ? parseIdentity(existingIdentity) : await generate();
      if (identity !== current) archived = archiveCurrentKey();
    } else {
      identity = current;
    }
  } else {
    identity = existingIdentity ? parseIdentity(existingIdentity) : await generate();
  }
  const publicKey = await publicKeyFor(identity);
  if (!/^age1[0-9a-z]+$/.test(publicKey)) throw new Error('could not derive the public key');
  const wrapped = await encryptWithPassphrase(Buffer.from(`# Kitchen Planner backup key — public key: ${publicKey}\n${identity}\n`), passphrase);
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${restoreKeyFile()}.tmp`, wrapped, { mode: 0o600 });
  fs.renameSync(`${restoreKeyFile()}.tmp`, restoreKeyFile());
  fs.writeFileSync(recipientFile(), `${publicKey}\n`, { mode: 0o644 });
  fs.mkdirSync(backupDir(), { recursive: true });
  const travel = path.join(backupDir(), 'restore-key.age');
  fs.writeFileSync(`${travel}.tmp`, wrapped, { mode: 0o640 });
  fs.renameSync(`${travel}.tmp`, travel);
  return { publicKey, archived };
}

function parseIdentity(text) {
  const m = String(text).match(IDENTITY_RE);
  if (!m) throw badRequest('That is not an age private key (it starts with AGE-SECRET-KEY-1).');
  return m[0];
}

async function generate() {
  const out = (await run('age-keygen', [], { stdout: true })).toString();
  const identity = (out.match(IDENTITY_RE) || [])[0];
  if (!identity) throw new Error('age-keygen gave no key');
  return identity;
}

// Passphrase → the private key, in memory. keyBytes defaults to the app's own.
async function unwrapIdentity(passphrase, keyBytes = null) {
  const bytes = keyBytes || fs.readFileSync(restoreKeyFile());
  const text = (await decryptWithPassphrase(bytes, passphrase)).toString('utf8');
  const m = text.match(IDENTITY_RE);
  if (!m) throw new Error('the restore key file holds no age key');
  return m[0];
}

module.exports = { setUpKey, unwrapIdentity, restoreKeyFile, publicKeyFor, hasKey, MIN_PASSPHRASE };
