-- 014_photos.sql — step 5 (PK design review 2026-12): "Illustrations for
-- vegetable. Stock photos for ingredients, tiffins etc. Option to substitute
-- with own image." The household's own photo, per dish / style / ingredient: a
-- file name inside this household's data folder (data/photos/<household>/).
-- NULL = fall back to the bundled image library, then the Tamil-initial tile
-- (src/data/images.js).
ALTER TABLE dish_items ADD COLUMN photo TEXT;
ALTER TABLE dish_families ADD COLUMN photo TEXT;
ALTER TABLE ingredients ADD COLUMN photo TEXT;
