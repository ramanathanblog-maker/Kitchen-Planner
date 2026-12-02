# Image library credits

- `veg/` — watercolour vegetable illustrations, generated with Canva's AI image
  generator (2026-12) from a fixed template PK approved: *"Watercolour botanical
  illustration of <name> (<English name>), a single vegetable, soft cream
  background, no text"*. Each image was checked by eye against the vegetable it
  names; wrong ones were regenerated (e.g. murungakkai needed "long, thin,
  ridged pods").
- From 2026-12-02, PK generated the rest (21 vegetables, 32 other
  ingredients) with Google Gemini, one prompt per
  picture (`PROMPTS.md`); Claude checks each, removes Gemini's corner
  sparkle mark, scales to 512 × 512 and saves as WebP (e.g. `veg_036.webp`).
- `family/` — all 38 dish-style illustrations by PK with Google Gemini
  (2026-12-02, one prompt each from `PROMPTS.md`, delivered as a zip);
  checked by eye, corner mark removed, 512 px WebP. PK chose illustrations
  over stock photos when Pexels stopped issuing API keys.
- `dish/` — empty: every dish uses its style's picture unless the household
  adds its own photo.

Files are named by the taxonomy's stable external ids (`veg_001.webp`,
`fam_004_001.webp`, …) so they work in every household and survive reseeds. To
add or replace one, drop a file with the right id here and restart the
app. Library images are kept as WebP only (512 × 512; the first 23 Canva ones
are 200 × 200, converted from PNG 2026-12-02); the app also accepts jpg/png. A household's own photo (taken in the app) always wins over
these.
