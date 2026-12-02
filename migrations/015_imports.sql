-- 015_imports.sql — step 7 (2026-12): past-meal archive import (PS's ~50
-- weeks). An import starts as a draft (the pasted/uploaded text, kept so the
-- review page survives a reload), is applied once, and can be undone as a
-- whole: the actual_meals rows it adds carry note = 'import:<id>'.
CREATE TABLE imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  who TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied', 'undone')),
  source_name TEXT,
  raw TEXT NOT NULL,
  rows_read INTEGER NOT NULL DEFAULT 0,
  meals_added INTEGER NOT NULL DEFAULT 0,
  meals_skipped INTEGER NOT NULL DEFAULT 0,
  date_from TEXT,
  date_to TEXT,
  applied_at TEXT,
  undone_at TEXT
);

-- Rule suggestions mined from history that PK has dismissed, so they don't
-- keep coming back. key = a stable description of the suggestion.
CREATE TABLE mining_dismissed (
  key TEXT PRIMARY KEY,
  who TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
