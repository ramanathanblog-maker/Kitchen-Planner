-- 013_shopping_and_kids.sql — step 3 (PK design review 2026-12).

-- Shared "got it" ticks on the shopping list. A tick counts for 7 days (PK),
-- then the ingredient shows as needed again. Replaces the old sticky
-- ingredients.leftover_flag checkbox in the UI (column left in place).
CREATE TABLE shopping_ticks (
  ingredient_id INTEGER PRIMARY KEY REFERENCES ingredients(id),
  ticked_by TEXT,
  ticked_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Things bought that aren't dish ingredients (milk, curd, coffee powder…),
-- added by hand. Shown until ticked; a ticked item lingers 7 days, then drops.
CREATE TABLE shopping_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_en TEXT NOT NULL,
  name_ta TEXT,
  added_by TEXT,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_by TEXT,
  done_at TEXT
);

-- "Kids want something else" (PK): each swap at a meal, and — when "remember"
-- is ticked (the default) — which planned dish the kids skipped. A
-- household-level signal only, never a per-person profile (people model is v2):
-- dishes the kids keep skipping rank lower at noon, their swap-ins higher.
CREATE TABLE kids_swaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  slot TEXT NOT NULL CHECK (slot IN ('morning','noon','night')),
  skipped_dish_item_id INTEGER REFERENCES dish_items(id),
  swapped_dish_item_id INTEGER NOT NULL REFERENCES dish_items(id),
  remember INTEGER NOT NULL DEFAULT 1 CHECK (remember IN (0, 1)),
  who TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_kids_swaps_date ON kids_swaps (date);
