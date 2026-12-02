-- 017_ha_rules_real_feed.sql — Special-day rules corrected against real
-- descriptions from HA's panchangam feed (pulled on Predator 2026-12-02).
-- 016 may already be applied, so it is not edited; each rule here is only
-- replaced while it still equals what 016 seeded — a kind PK has tweaked on
-- the Special days page keeps his version.
--
-- - Amavasai: reckoned in the afternoon period (aparahna), which the feed
--   gives as *அபராஹ்ண-காலம்*; was noon.
-- - Pournami: the feed spells it பௌர்ணமாஸீ.
-- - Sankatahara Chaturthi: the day chaturthi runs at moonrise (feed's
--   *சந்த்ரோதயம்*), spelt சதுர்தீ; was sunset, which put it a day late.
-- - Krithigai: the feed writes க்ரு'த்திகா (matched already; listed for clarity).
UPDATE special_day_types
   SET ha_rule = '{"kind":"tithi","names":["அமாவாஸ்யா","அமாவாசை","அமாவாஸை"],"at":"aparahna"}'
 WHERE ha_rule = '{"kind":"tithi","names":["அமாவாஸ்யா","அமாவாசை","அமாவாஸை"],"at":"noon"}';
UPDATE special_day_types
   SET ha_rule = '{"kind":"tithi","names":["பௌர்ணமாஸீ","பௌர்ணமீ","பௌர்ணமி","பூர்ணிமா","பௌர்ணமை"],"at":"sunset"}'
 WHERE ha_rule = '{"kind":"tithi","names":["பௌர்ணமீ","பௌர்ணமி","பூர்ணிமா","பௌர்ணமை"],"at":"sunset"}';
UPDATE special_day_types
   SET ha_rule = '{"kind":"tithi","names":["சதுர்தீ","சதுர்த்தீ","சதுர்த்தி"],"at":"moonrise","paksha":"krishna"}'
 WHERE ha_rule = '{"kind":"tithi","names":["சதுர்த்தீ","சதுர்த்தி","சதுர்தீ"],"at":"sunset","paksha":"krishna"}';
UPDATE special_day_types
   SET ha_rule = '{"kind":"nakshatra","names":["க்ரு''த்திகா","க்ருத்திகா","கிருத்திகை","கார்த்திகை","க்ருத்திகை"],"at":"sunrise"}'
 WHERE ha_rule = '{"kind":"nakshatra","names":["க்ருத்திகா","கிருத்திகை","கார்த்திகை","க்ருத்திகை"],"at":"sunrise"}';
