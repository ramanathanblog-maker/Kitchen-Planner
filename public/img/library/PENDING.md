# Illustrations still to generate

Canva allows ~2 generations per cooldown window, so the library fills in over
time. Template (PK-approved): *"Watercolour botanical illustration of <name>
(<English>), a single vegetable, soft cream background, no text"*; dishes:
*"Watercolour illustration of <dish> (<description>), served South Indian
style, soft cream background, no text"*. Check each by eye; save as
`veg/<id>.png` or `family/<id>.png`; delete the line here.

## Vegetables & greens (veg/)
- veg_015 senaikkizhangu (elephant foot yam)
- veg_016 seppankizhangu (taro root, colocasia)
- veg_017 vendaikkai (okra, lady's finger)
- veg_018 cauliflower
- veg_019 karunaikkizhangu (karunai yam, a small wild yam)
- veg_020 kovakkai (ivy gourd, tindora)
- veg_021 vazhaikkai (raw green plantain)
- veg_027 sweet corn (corn cob)
- veg_030 sundaikkai (turkey berry, a small cluster of green berries)
- veg_031 kothavarangai (cluster beans)
- veg_032 manathakkali (black nightshade berries with leaves)
- veg_034 peerkangai (ridge gourd)
- veg_036 vallarai keerai (Indian pennywort leaves, a single bunch)
- veg_037 araikeerai (amaranth leaves, a single bunch)
- veg_038 murungakeerai (moringa leaves, a single sprig)
- veg_039 paalak keerai (spinach, a single bunch)
- veg_040 mulai keerai (tender amaranth sprouts, a single bunch)
- veg_041 pavarkkai (bitter gourd)
- veg_042 mushroom (button mushrooms)
- veg_044 baby corn
- veg_048 corn (dried corn cob)
- veg_053 sweet potato
- veg_055 capsicum (green bell pepper)
- veg_060 pirandai (adamant creeper, square green stems)
- veg_071 maravallikizhangu (tapioca, cassava root)
- veg_073 poosanikkai (ash gourd)
- veg_075 thakkali (tomato)
- veg_076 kothamalli (coriander leaves, a single bunch)
- veg_077 pudhina (mint leaves, a single sprig)
- veg_078 vellarikkai (cucumber)

## Dish styles (family/) — one per style, falls back for every dish in it
- fam_004_001 regular sambar · fam_004_002 arachuvitta sambar/pitlai
- fam_002_001 morkuzhambu · plain kozhambu · vathakozhambu · rasam
- regular koottu · aviyal · porichakootu · kari · roast kari · chukka
- thuruval · kosumalli · usili · pachadi · thogayal · masiyal · variety rice
- dosai · oothappam · aval · sevai · pongal · upma · adai · chapathi · poori
- bajji · aapam · vadai · north indian tiffin · sides gravy · snacks
- appalam · pappadam · vadaam · chutney
(External ids: `SELECT external_id, name_en FROM dish_families`.)
