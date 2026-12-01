-- 012_drafts.sql — weekly auto-draft (PK design review 2026-12).
--
-- plans.drafted = 1 marks a dish the planner placed on its own (the Friday
-- auto-draft or "Draft the week"), so the Week screen can tag it "drafted"
-- until a person accepts it ("Looks good") or touches that meal. It is
-- display state only: the engine, shopping list and Today treat drafted plans
-- exactly like hand-picked ones.
ALTER TABLE plans ADD COLUMN drafted INTEGER NOT NULL DEFAULT 0 CHECK (drafted IN (0, 1));

-- When the auto-draft runs: ISO weekday (1 = Mon … 7 = Sun) and hour, IST.
-- PK's choice: Friday 7 PM. It drafts the *next* Monday–Sunday, mornings and
-- noons only, never a meal that already has a dish. Data, so PK can change
-- the time (or set "enabled": false) without a code change.
INSERT OR IGNORE INTO settings (key, value)
VALUES ('auto_draft', '{"enabled":true,"weekday":5,"hour":19}');
