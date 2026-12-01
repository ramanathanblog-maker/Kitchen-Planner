-- 010_data_integrity.sql — 2026-12 hardening pass.
--
-- 1. special_day_dates/assignments rows with a non-ISO date. The Predator DB
--    held a `date = ''` Amavasai row (handover report 2026-12-01 §2) created
--    through the UI before dates were validated. Such a row can never match a
--    real day, so deleting it loses nothing; the API now rejects malformed
--    dates (src/routes/validate.js dateFieldsMiddleware) so it can't recur.
DELETE FROM special_day_dates
WHERE date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';
DELETE FROM special_day_assignments
WHERE date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';

-- 2. One rule per (ingredient, family) and one repeat rule per dish (Audit
--    2026-07-18 code #9). Before this, rejecting the same dish twice created
--    two cooldown rules and the engine silently consulted only the lowest id.
--    Duplicates (none existed on the live DB at audit time) collapse to the
--    newest row, i.e. the household's most recent teaching wins. Teach now
--    upserts (src/routes/teach.js), so these indexes are the backstop.
DELETE FROM ingredient_family_rules
WHERE id NOT IN (SELECT MAX(id) FROM ingredient_family_rules GROUP BY ingredient_id, family_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ingredient_family_rules_pair
  ON ingredient_family_rules (ingredient_id, family_id);

DELETE FROM dish_repeat_rules
WHERE id NOT IN (SELECT MAX(id) FROM dish_repeat_rules GROUP BY dish_item_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_dish_repeat_rules_dish
  ON dish_repeat_rules (dish_item_id);
