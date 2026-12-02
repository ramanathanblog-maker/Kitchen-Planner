-- 016_ha_special_days.sql — Special days from Home Assistant (PK 2026-12-02).
-- HA on Predator has a daily panchangam calendar (Google Calendar feed); the
-- planner reads its next 60 days and fills special_day_dates itself.
--
-- source: 'manual' (typed in Special days, never touched by the sync) or 'ha'
-- (added by the sync, replaced on every sync). ha_rule on a kind of day says
-- which panchangam fact makes a date that kind: JSON
--   {"kind":"tithi"|"nakshatra","names":[...spellings],"at":"sunrise"|"noon"|"sunset","paksha":"krishna"|"shukla"?}
-- NULL = not synced from HA.
ALTER TABLE special_day_dates ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ha'));
ALTER TABLE special_day_types ADD COLUMN ha_rule TEXT;

-- An existing Amavasai kind (any usual spelling) keeps its restrictions and
-- just gains the rule; otherwise it is created blocking onion and garlic.
UPDATE special_day_types
   SET ha_rule = '{"kind":"tithi","names":["அமாவாஸ்யா","அமாவாசை","அமாவாஸை"],"at":"noon"}'
 WHERE lower(name) IN ('amavasai', 'amavasya', 'amavasai day', 'amavasya day');
INSERT INTO special_day_types (name, restricts_onion, restricts_garlic, ha_rule)
SELECT 'Amavasai', 1, 1, '{"kind":"tithi","names":["அமாவாஸ்யா","அமாவாசை","அமாவாஸை"],"at":"noon"}'
 WHERE NOT EXISTS (SELECT 1 FROM special_day_types WHERE ha_rule LIKE '%அமாவாஸ்யா%');

-- The rest are labels (no restrictions) — PK 2026-12-02: "others as labels,
-- with options to tweak later". Rules mirror HA's own templates where they
-- exist (Ekadashi at sunrise, Pradosham at sunset, Sashti at noon).
INSERT OR IGNORE INTO special_day_types (name, ha_rule) VALUES
  ('Pournami', '{"kind":"tithi","names":["பௌர்ணமீ","பௌர்ணமி","பூர்ணிமா","பௌர்ணமை"],"at":"sunset"}'),
  ('Ekadasi', '{"kind":"tithi","names":["ஏகாதஶீ","ஏகாதசி","ஏகாதசீ"],"at":"sunrise"}'),
  ('Pradosham', '{"kind":"tithi","names":["த்ரயோதஶீ","திரயோதசி","த்ரயோதசி","த்ரயோதசீ"],"at":"sunset"}'),
  ('Sashti', '{"kind":"tithi","names":["ஷஷ்டீ","சஷ்டி","ஷஷ்டி"],"at":"noon"}'),
  ('Krithigai', '{"kind":"nakshatra","names":["க்ருத்திகா","கிருத்திகை","கார்த்திகை","க்ருத்திகை"],"at":"sunrise"}'),
  ('Sankatahara Chaturthi', '{"kind":"tithi","names":["சதுர்த்தீ","சதுர்த்தி","சதுர்தீ"],"at":"sunset","paksha":"krishna"}');
UPDATE special_day_types SET ha_rule = '{"kind":"tithi","names":["பௌர்ணமீ","பௌர்ணமி","பூர்ணிமா","பௌர்ணமை"],"at":"sunset"}' WHERE name = 'Pournami' AND ha_rule IS NULL;
UPDATE special_day_types SET ha_rule = '{"kind":"tithi","names":["ஏகாதஶீ","ஏகாதசி","ஏகாதசீ"],"at":"sunrise"}' WHERE name = 'Ekadasi' AND ha_rule IS NULL;
UPDATE special_day_types SET ha_rule = '{"kind":"tithi","names":["த்ரயோதஶீ","திரயோதசி","த்ரயோதசி","த்ரயோதசீ"],"at":"sunset"}' WHERE name = 'Pradosham' AND ha_rule IS NULL;
