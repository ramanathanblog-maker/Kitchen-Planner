# Image library credits

- `veg/` — watercolour vegetable illustrations, generated with Canva's AI image
  generator (2026-12) from a fixed template PK approved: *"Watercolour botanical
  illustration of <name> (<English name>), a single vegetable, soft cream
  background, no text"*. Each image was checked by eye against the vegetable it
  names; wrong ones were regenerated (e.g. murungakkai needed "long, thin,
  ridged pods").
- From 2026-12-02, PK generates the rest with Google Gemini, one prompt per
  picture (`PROMPTS.md`); Claude checks each, removes Gemini's corner
  sparkle mark, scales to 512 × 512 and saves as WebP (e.g. `veg_036.webp`).
- `dish/`, `family/` — watercolour dish illustrations, same process (PK chose
  illustrations over stock photos when Pexels stopped issuing API keys).

Files are named by the taxonomy's stable external ids (`veg_001.png`,
`fam_004_001.png`, …) so they work in every household and survive reseeds. To
add or replace one, drop a file with the right id here (webp/jpg/png) and
restart the app. A household's own photo (taken in the app) always wins over
these.
