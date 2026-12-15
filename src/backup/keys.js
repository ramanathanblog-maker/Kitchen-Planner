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

// existingIdentity: optional "AGE-SECRET-KEY-1…" (keep the key the current
// bundles were made with). Without it a new key pair is made.
async function setUpKey({ passphrase, existingIdentity = null }) {
  checkPassphrase(passphrase);
  let identity;
  if (existingIdentity) {
    const m = String(existingIdentity).match(IDENTITY_RE);
    if (!m) {
      const e = new Error('That is not an age private key (it starts with AGE-SECRET-KEY-1).');
      e.status = 400;
      throw e;
    }
    identity = m[0];
  } else {
    const out = (await run('age-keygen', [], { stdout: true })).toString();
    identity = (out.match(IDENTITY_RE) || [])[0];
    if (!identity) throw new Error('age-keygen gave no key');
  }
  const publicKey = await publicKeyFor(identity);
  if (!/^age1[0-9a-z]+$/.test(publicKey)) throw new Error('could not derive the public key');
  const wrapped = encryptWithPassphrase(Buffer.from(`# Kitchen Planner backup key — public key: ${publicKey}\n${identity}\n`), passphrase);
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(restoreKeyFile(), wrapped, { mode: 0o600 });
  fs.writeFileSync(recipientFile(), `${publicKey}\n`, { mode: 0o644 });
  fs.mkdirSync(backupDir(), { recursive: true });
  const travel = path.join(backupDir(), 'restore-key.age');
  fs.writeFileSync(`${travel}.tmp`, wrapped, { mode: 0o640 });
  fs.renameSync(`${travel}.tmp`, travel);
  return { publicKey };
}

// Passphrase → the private key, in memory. keyFile defaults to the app's own.
function unwrapIdentity(passphrase, keyBytes = null) {
  const bytes = keyBytes || fs.readFileSync(restoreKeyFile());
  const text = decryptWithPassphrase(bytes, passphrase).toString('utf8');
  const m = text.match(IDENTITY_RE);
  if (!m) throw new Error('the restore key file holds no age key');
  return m[0];
}

module.exports = { setUpKey, unwrapIdentity, restoreKeyFile, publicKeyFor, MIN_PASSPHRASE };
