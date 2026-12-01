// The household's own photos (step 5, PK: "option to substitute with own
// image"). The phone resizes before upload (≤ 1200 px JPEG, src/views/
// layout.js photo picker), so files stay small. Stored next to this
// household's database in photos/<household>/ — never in the image
// container — and served back at /photos/<file>.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { ApiError } = require('./errors');

const TABLES = { dish: 'dish_items', ingredient: 'ingredients', family: 'dish_families' };
const MAX_BYTES = 4 * 1024 * 1024;

function photoDir(db) {
  const base = path.basename(db.name, path.extname(db.name));
  return path.join(path.dirname(db.name), 'photos', base);
}

// Trust the bytes, not the Content-Type.
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return null;
}

function photoPageRouter(db) {
  const router = express.Router();
  router.get('/photos/:file', (req, res, next) => {
    const file = path.basename(req.params.file);
    if (!/^[a-z]+-\d+-[0-9a-f]{12}\.(jpg|png|webp)$/.test(file)) return next();
    const full = path.join(photoDir(db), file);
    if (!fs.existsSync(full)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    return res.sendFile(full);
  });
  return router;
}

function photoApiRouter(db) {
  const router = express.Router();
  const raw = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'], limit: MAX_BYTES });

  function target(req) {
    const table = TABLES[req.params.kind];
    if (!table) throw new ApiError(400, 'kind must be dish, ingredient or family');
    const id = Number(req.params.id);
    const row = Number.isInteger(id) ? db.prepare(`SELECT id, photo FROM ${table} WHERE id = ?`).get(id) : null;
    if (!row) throw new ApiError(404, 'not_found');
    return { table, row };
  }
  function removeFile(file) {
    if (!file) return;
    const full = path.join(photoDir(db), path.basename(file));
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }

  router.post('/:kind/:id', raw, (req, res) => {
    const { table, row } = target(req);
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const ext = sniff(buf);
    if (!ext) throw new ApiError(400, 'that file is not a JPEG, PNG or WebP photo');
    fs.mkdirSync(photoDir(db), { recursive: true });
    const file = `${req.params.kind}-${row.id}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(photoDir(db), file), buf);
    db.prepare(`UPDATE ${table} SET photo = ? WHERE id = ?`).run(file, row.id);
    removeFile(row.photo);
    res.status(201).json({ photo: file, url: `/photos/${file}` });
  });

  router.delete('/:kind/:id', (req, res) => {
    const { table, row } = target(req);
    db.prepare(`UPDATE ${table} SET photo = NULL WHERE id = ?`).run(row.id);
    removeFile(row.photo);
    res.status(204).end();
  });

  return router;
}

module.exports = { photoPageRouter, photoApiRouter, photoDir, sniff };
