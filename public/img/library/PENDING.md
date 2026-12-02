# Pictures still needed (PK generating these himself, 2026-12-02)

Canva generation by Claude stopped at PK's request. All 44 vegetables and
greens and all 38 dish styles are done; only the optional ingredients (C)
remain.

**Format:** square, 512 × 512 px (shown at 56–64 px, sharp on phones up to
3×), any format — Claude converts to 512 × 512 WebP. Watercolour on a soft cream background (about
`#FDFCF1`, like the existing ones), subject centred with a little margin, no
text. Name each file exactly as below (any of .png/.jpg/.webp); the app
picks it up on the next start.

Ready-to-paste prompts, one per picture: `PROMPTS.md` (this folder).

Prompt template that worked: *"Watercolour botanical illustration of
<name> (<English>), a single vegetable, soft cream background, no text"*;
styles: *"Watercolour illustration of <dish> (<description>), served South
Indian style, soft cream background, no text"*.

## A. Vegetables & greens — all 44 done (2026-12-02)

## B. Dish styles — all 38 done (2026-12-02, PK via Gemini)

## C. Other ingredients → `veg/` (optional, lower priority)
These show in the full kitchen picker and ingredient lists; with no picture
they get a Tamil-letter tile, which is fine.

veg_023 Groundnut · veg_024 Black Channa · veg_025 White Channa · veg_026
Payaru · veg_028 Red Kidney Beans · veg_029 Double Beans · veg_033 Onion ·
veg_035 Kollu · veg_043 Paneer · veg_045 Soya Chunks · veg_046 Green Peas ·
veg_047 Pachapayaru · veg_049 Dates · veg_050 Nuts · veg_051 Fruits ·
veg_054 Egg · veg_056 Poondu (garlic) · veg_057 Karuveppillai (curry leaves)
· veg_058 Milagu (pepper) · veg_059 Mango (raw) · veg_061 Marundhu Masala ·
veg_062 Puli (tamarind) · veg_063 Inji (ginger) · veg_064 Jeeragam (cumin) ·
veg_065 Kandanthippili · veg_066 Veppampoo (neem flower) · veg_067
Pineapple · veg_068 Paruppu (toor dal) · veg_069 Ulundhu (urad dal) ·
veg_070 Arisi (rice) · veg_072 Thengai (coconut) · veg_074 Lemon

## Getting them in
Send them in the chat (any names — say which is which, or name them as
above) and Claude resizes to 512 px, checks, commits and pushes. Or commit
them yourself into `public/img/library/veg/` and `public/img/library/family/`.
Add a line to CREDITS.md for the source.
