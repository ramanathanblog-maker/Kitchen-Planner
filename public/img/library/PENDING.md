# Pictures — status and how to add more

Canva generation by Claude stopped at PK's request. Everything is done: all 76 ingredients and all 38 dish styles have a
picture. New ones (a new vegetable or style) follow the same steps.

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

## C. Other ingredients — all 32 done (2026-12-02, PK via Gemini)

## Getting them in
Send them in the chat (any names — say which is which, or name them as
above) and Claude resizes to 512 px, checks, commits and pushes. Or commit
them yourself into `public/img/library/veg/` and `public/img/library/family/`.
Add a line to CREDITS.md for the source.
