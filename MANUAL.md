# Kitchen Planner — Household Manual

v2.0 — 2026-12-02 (the redesign). v1.0 (2026-07-18) is in git history.

For PK, RP and PS, day to day. This is the one and only MANUAL.md, updated in
place as things change.

---

## Getting started

1. On the home WiFi, open Predator's address on port 3010 —
   `http://192.168.78.x:3010` (PK has the last number).
2. Pick who you are — **PK**, **RP** or **PS**. The phone remembers it. There's
   no password; your name just labels who changed what. RP sees RP's
   household, PS sees PS's. PK can switch between both (the switch is at the
   top of the page).
3. Add it to the home screen (Safari: Share → Add to Home Screen; Chrome:
   menu → Install app). From then on it opens full screen, like an app.

The four tabs at the bottom: **Today**, **Week**, **Shopping**, **Kitchen**.

---

## Today

One card per meal: **Morning** (rice meal), **Noon** (tiffin), **Night**. The
meal that's coming up next is marked **Now**.

Under the date, today's **tithi** from Home Assistant (e.g. *Tithi · நவமீ*). If
the tithi changes during the day it shows both, e.g. *நவமீ · தஶமீ by sunset*.
It's the same reading that decides Ekadasi, Sashti and Pradosham in Home
Assistant. Shown on today only; if Home Assistant is unreachable the line is
simply missing.

- **Nothing planned?** Tap **Suggest a meal** — the planner fills the usual
  shape (gravy, rasam, kootu, kari in the morning; tiffin and chutney at noon)
  from what suits today. Or **Pick myself** to choose. Night varies too much
  to suggest, so it's always **Plan night** / pick yourself.
- **When it's eaten:** **Eaten as planned** logs the whole meal. Or swipe a
  single dish **right** when it's eaten, **left** to remove it.
- **Something else was eaten** — log what was actually eaten instead. This
  works for any day, including past ones.
- **Kids want something else** (noon) — shows a few tiffins the kids haven't
  had lately; tap one to log it. "Remember" is ticked by default, so the
  planner learns which tiffins they skip and which they ask for, and suggests
  accordingly. You can untick it for a one-off.

To see or log another day, open it from **Week**.

## Week

A strip of the next seven days, with dots for what's planned. Tap a day to see
its meals.

- **Drafted for you:** every **Friday at 7 PM** the planner drafts next week's
  empty mornings and noons. Drafts show **Drafted for you** until someone
  touches them. **Looks good** accepts them all; **Review day by day** to
  change any. A draft is just a suggestion — nothing is bought or cooked off
  it until you accept or change it.
- **Draft the N empty mornings** fills empty days any time, without waiting
  for Friday.

## Planning a meal

Tap a meal anywhere (Today or Week) to open it. You'll see the meal's courses
(e.g. Gravy, Rasam, Kootu, Kari) with a few picks under each — the dishes that
suit the day best right now.

- **Tap a pick to choose it.** Tap another to swap it in.
- **Suggest the rest** fills whatever courses are still empty.
- **More** (or **Show dishes**) opens the full list for that course, grouped by
  style, with a search box.
- **What's in the kitchen?** — tap the vegetables you have. Suggestions use
  those first. Handy before the weekly shop.
- Picks that **reuse** something (e.g. **From this morning**) are marked.
- A dish with a problem says why: **We avoid …** (a rule), or that it was had
  recently. Blocked dishes can't be chosen; others are just a gentle warning.
- Choosing a dish that **replaces the meal** (e.g. a variety rice) asks first
  and shows what it will clear.
- Don't want a dish? Tap its **✕** in the full list: **Not for a while** rests
  it for about 90 days, **We avoid …** sets a rule for that vegetable in that
  style, **Just not today** only skips it today. Every such change can be
  undone from **Kitchen → Recent changes**.

**Past days are locked** for plans: RP and PS can't change what was planned
for a day that's gone (only PK can). What was **eaten** can always be logged
or corrected.

## Shopping

**Tomorrow** or **Rest of the week** — what the planned meals need, grouped by
aisle. Today is never included (assume it's already in the kitchen).

- Tap an item to tick it off. Ticks clear by themselves after 7 days.
- **Add an item** for anything the plan doesn't know about (milk, curd, coffee
  powder…). These show under **Added by hand**.
- **Share** sends the list as plain text (WhatsApp etc.).

## Kitchen — what the planner knows

- **What goes with what** — the quickest way to teach it. Pick a dish style
  (e.g. Poricha Kuzhambu) and tap each vegetable: **goes** or **doesn't go**.
  Or start from a vegetable and see every style. You don't need to fill it all
  in at once — add rules as they come up ("vendakkai doesn't go in poricha
  kuzhambu"). Typing a new style's name in English fills the Tamil name
  automatically; check it and correct if needed.
- **Things we avoid** — the same rules as a list, with a reason and strength.
- **How often dishes repeat** — "at least N days apart" per dish.
- **What kids skip** — what the kids swapped out, and what they ask for.
- **Special days** — Amavasai, Ekadasi, Pradosham, Pournami, Sashti, Krithigai
  and Sankatahara Chaturthi come in by themselves from Home Assistant's
  panchangam (marked *from Home Assistant*). On **Amavasai** the planner keeps
  onion and garlic dishes off the menu and says why; the others just show as a
  label on Today and Week. Tap a kind of day to change that (e.g. make another
  day no-onion too). You can still add a date by hand, and removing one that
  came from Home Assistant keeps it removed.
- **Recent changes** — everything anyone changed, with **Undo**. Undo never
  erases the record; it adds a new entry putting things back.
- **Needs your input** — dishes still waiting for details.

**Your own photos:** tap a dish's **✕** in the full list — the same sheet has
**Use my own photo**, which replaces the picture everywhere (the phone shrinks
it before uploading). **Remove my photo** goes back to the illustration.

## On the Home Assistant dashboard

Today's meals and tomorrow's shopping show on the HA dashboard. PK sets this
up once — see `docs/HOME_ASSISTANT.md`.

---

## For PK

These appear under **Kitchen → For PK** only when PK is picked.

### Import past meals

Brings in what was cooked before the app, so suggestions know what was made
lately and **Rules from history** has something to learn from.

1. **Kitchen → Import past meals.** Paste from the spreadsheet, or choose the
   CSV file. Either shape works:
   - one meal per line: `date, meal, dish` (several dishes split by `;` or `+`;
     a blank date means the same day as above), or
   - one day per line with a header row `Date, Lunch, Tiffin, Dinner`.

   Dates are day first (03/11/2025), or 2025-11-03, or 3 Nov 2025. Lunch/rice
   = morning, tiffin/evening = noon, dinner = night.
2. **Read it.** The next page lists every dish name with how it matched:
   **Not found**, **Look close — check these**, **Matched**. Spelling and word
   order don't matter much ("Vendakkai mor kuzhambu" finds Morkuzhambu
   Vendaikkai; "Beans poriyal" finds Beans Kari). For each one not found, pick
   the dish it means, or leave it empty to skip. A dish not in the list at all
   (e.g. Idli) — add it first, then come back; the page keeps.
3. **Import N meals.** Meals already logged for a day are left alone.
4. Changed your mind? Open the import and **Undo this import** — it removes
   exactly what it added.

### Rules from history

Patterns in what was actually eaten, each with its evidence ("10 of the 10
days with Morkuzhambu had Adai at noon"):

- **Morning → noon** — a tiffin that keeps following a morning gravy.
- **How often dishes repeat** — a dish that never came back sooner than N days.
- **Doesn't go** — a vegetable and a style both cooked often, never together.

Nothing changes until you tap **Add rule**. **Not really** hides a suggestion
for good. Added rules appear in Recent changes and can be undone. Needs at
least four weeks of meals.

### Dish list

The dishes, styles and vegetables both households start from (the taxonomy
file). Each household's own additions and rules are never touched by it.

- **Download** a copy, edit it on a computer, and **load it** back — or edit
  in place under **Edit**. Raise the `version` when you change something.
- **Check** first, always. It tries the new list against a copy of both
  households' data and shows every change, and anything that would stop it
  (e.g. removing a dish that's still in someone's plan). Nothing is changed.
- **Save for both households** is only offered after a clean Check. It keeps
  the previous copy as a backup file. If someone else saved in between, it
  refuses — reload and redo your change.
- **Go back to the app's copy** drops your edited list and returns to the one
  that came with the app.

### Backups

**Kitchen → For PK → Backups.** Everything the app holds — both kitchens' plans, history and rules, settings (the Home Assistant token too) and photos — is encrypted every hour and copied off Predator.

- **Set up once:** a long passphrase (five or six random words), typed twice. Keep it in the password manager **and on paper**: without it nobody can open a backup, including you. Setting up and restoring only work over Tailscale (`http://100.67.73.122:3010`) — never over home Wi-Fi.
- **Changing the passphrase:** type the current one, then the new one twice. The key stays the same, so every older backup opens with the new passphrase. (*Make a brand-new key* is only for when the key may have leaked: the old key is kept next to the backups as `restore-key-<date>.age` and still opens the older ones with the old passphrase.)
- **Restore points:** every backup of the last two days, then one a day for two weeks and one a week for two months. **Restore** on one takes both kitchens back to that moment; a backup of how things were just before is made first, so it can be undone. The app restarts; phones reconnect within a minute.
- **If Predator is lost:** install the app on the new machine (OPERATIONS.md → "Rebuild Predator from scratch"), open it over Tailscale — it greets you with **Welcome** — choose the newest backup and `restore-key.age` from OneDrive, type the passphrase. Everything comes back as it was at that hour.

### Updates

**Kitchen → For PK → Updates.** New versions of the planner come from GitHub. When one is waiting, PK sees a green dot on the **Kitchen** tab and a line on **Today** ("Update available — have a look"), and the Kitchen page says "1 change waiting". RP and PS never see these. The Updates page lists what changed; **Update now** installs it. The planner is offline for about a minute, and phones reconnect by themselves. A copy of the data is taken first. If the new version doesn't start, Predator goes back to the one before on its own. **Go back to the version before** undoes the last update; if that update changed how data is stored, the page warns you first that entries since then go back too.

The first time, Predator needs a one-time setup command (the page shows it). After that, updates are a tap.

### Past days

PK can still change a past day's plan (RP and PS see it locked).
