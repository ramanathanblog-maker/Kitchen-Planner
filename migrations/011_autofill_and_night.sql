-- 011_autofill_and_night.sql — 2026-12 revisit (DECISIONS.md #2, #7).
--
-- `autofill: true` marks the everyday core of a meal: the rows "Suggest a
-- meal" fills in one tap. It's data in the same settings row as everything
-- else about the pattern, so PK can move the flag without a code change.
-- Morning: gravy, rasam, kootu, kari. Noon: tiffin + chutney. Night: none.
-- Each update is guarded on the row's role (same idiom as 009), so a pattern
-- PK has already rearranged is left alone instead of being mis-flagged.
UPDATE settings SET value = json_set(value, '$.morning.rows[0].autofill', json('true'))
WHERE key = 'meal_patterns' AND json_extract(value, '$.morning.rows[0].role') = 'main_gravy';
UPDATE settings SET value = json_set(value, '$.morning.rows[1].autofill', json('true'))
WHERE key = 'meal_patterns' AND json_extract(value, '$.morning.rows[1].role') = 'secondary_gravy';
UPDATE settings SET value = json_set(value, '$.morning.rows[2].autofill', json('true'))
WHERE key = 'meal_patterns' AND json_extract(value, '$.morning.rows[2].role') = 'semi_solid_side';
UPDATE settings SET value = json_set(value, '$.morning.rows[3].autofill', json('true'))
WHERE key = 'meal_patterns' AND json_extract(value, '$.morning.rows[3].role') = 'dry_side';
UPDATE settings SET value = json_set(value, '$.noon.rows[0].autofill', json('true'))
WHERE key = 'meal_patterns' AND json_extract(value, '$.noon.rows[0].role') = 'tiffin_main';
UPDATE settings SET value = json_set(value, '$.noon.rows[2].autofill', json('true'))
WHERE key = 'meal_patterns' AND json_extract(value, '$.noon.rows[2].role') = 'condiment';

-- Night is free-pick by design now (PK, 2026-12: "varies a lot"), not an
-- interim stopgap: replace the provisional note with a plain one.
UPDATE settings SET value = json_set(value, '$.night.note', 'Night varies — pick whatever suits the day.')
WHERE key = 'meal_patterns' AND json_extract(value, '$.night.rows[0].role') IS NOT NULL;
