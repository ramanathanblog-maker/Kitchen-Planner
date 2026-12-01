// GET /api/knowledge_events — append-only audit list.
// POST /api/knowledge_events/:id/undo — reverses the recorded change by writing a
// NEW event with source='undo' (never deletes the original, per CLAUDE.md A3.5
// append-only audit; 'undo' is a distinct source value — see migration 005 — so a
// reversal is never indistinguishable from a fresh manual_edit in the timeline):
//   - old_value null (row was created)  -> undo deletes the row
//   - new_value null (row was deleted)  -> undo re-inserts the row as it was
//   - otherwise (update)                -> undo writes old_value's fields back
const express = require('express');
const { ApiError } = require('./errors');
const { assertInDomain } = require('./validate');
const { logEvent } = require('./resource');

function knowledgeEventsRouter(db) {
  const router = express.Router();

  router.get('/', (req, res) => {
    let sql = 'SELECT * FROM knowledge_events';
    const params = [];
    const clauses = [];
    if (req.query.table) {
      clauses.push('table_name = ?');
      params.push(req.query.table);
    }
    if (req.query.row_id) {
      clauses.push('row_id = ?');
      params.push(req.query.row_id);
    }
    if (clauses.length) sql += ` WHERE ${clauses.join(' AND ')}`;
    sql += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(Number(req.query.limit) || 100, Number(req.query.offset) || 0);
    res.json(db.prepare(sql).all(...params));
  });

  router.post('/:id/undo', (req, res) => {
    const event = db.prepare('SELECT * FROM knowledge_events WHERE id = ?').get(req.params.id);
    if (!event) throw new ApiError(404, 'not_found');

    const oldValue = event.old_value ? JSON.parse(event.old_value) : null;
    const newValue = event.new_value ? JSON.parse(event.new_value) : null;
    // Dishes added/removed in "What goes with what" carry their ingredient
    // links as `_ingredients` (not a column): split them off here and replay
    // them alongside the row, so undo never leaves a dish without its vegetable
    // or trips the dish_item_ingredients foreign key.
    const oldLinks = oldValue && oldValue._ingredients;
    if (oldValue) delete oldValue._ingredients;
    if (newValue) delete newValue._ingredients;
    const table = event.table_name;
    const rowId = event.row_id;

    const result = db.transaction(() => {
      const before = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(rowId) || null;
      let after;

      if (oldValue === null && newValue !== null) {
        // was a create -> undo deletes
        if (table === 'dish_items') db.prepare('DELETE FROM dish_item_ingredients WHERE dish_item_id = ?').run(rowId);
        db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(rowId);
        after = null;
      } else if (newValue === null && oldValue !== null) {
        // was a delete -> undo re-inserts exactly as it was
        if (oldValue.scope !== undefined) assertInDomain(oldValue.scope, 'scope', 'scope');
        const cols = Object.keys(oldValue);
        db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(
          ...cols.map((c) => oldValue[c])
        );
        if (table === 'dish_items' && Array.isArray(oldLinks)) {
          for (const l of oldLinks) {
            db.prepare('INSERT OR IGNORE INTO dish_item_ingredients (dish_item_id, ingredient_id, role) VALUES (?, ?, ?)').run(rowId, l.ingredient_id, l.role);
          }
        }
        after = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(rowId);
      } else {
        // was an update -> undo writes old_value's fields back. On versioned
        // tables the version moves *forward* past the current row instead of
        // being restored verbatim: rewinding it would let a client still
        // holding the pre-undo version overwrite the undo with no 409 (Audit
        // 2026-07-18 code #7). Scope is re-validated for the same reason the
        // rule routes validate it: undo must not be the one unchecked door.
        if (oldValue.scope !== undefined) assertInDomain(oldValue.scope, 'scope', 'scope');
        const cols = Object.keys(oldValue).filter((c) => c !== 'id' && c !== 'version');
        const bumpVersion = before && before.version !== undefined;
        db.prepare(
          `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}${bumpVersion ? ', version = ?' : ''} WHERE id = ?`
        ).run(...cols.map((c) => oldValue[c]), ...(bumpVersion ? [before.version + 1] : []), rowId);
        after = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(rowId);
      }

      logEvent(db, { who: req.editor, tableName: table, rowId, oldValue: before, newValue: after, source: 'undo' });
      return after;
    })();

    res.json({ undone_event_id: event.id, result });
  });

  return router;
}

module.exports = { knowledgeEventsRouter };
