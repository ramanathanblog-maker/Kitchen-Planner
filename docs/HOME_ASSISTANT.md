# Kitchen Planner on the Home Assistant dashboard

v1.1 — 2026-12-02 (real address filled in). PK applies this in Home Assistant. Nothing here changes Predator, the shared compose file, or the app's data. HA only **reads** from Kitchen Planner and never writes.

**Address used below:** `http://192.168.78.187:3010`, Predator's LAN address (checked 2026-12-02). HA runs on Predator itself with host networking, so this is the same machine; use the LAN IP, not the Tailscale IP. If Predator's address ever changes (consider a DHCP reservation), replace it here and in HA. Check from Predator:

```bash
curl -s http://192.168.78.187:3010/api/display/ha | head -c 300
```

**Which household:** both cards show the same household as the wall display. That is RP's by default, or `KITCHEN_KIOSK_HOUSEHOLD` in the compose block.

---

## Option 1 — Native card (recommended)

This works wherever HA itself works, including away from home, because HA fetches the data on the LAN. It follows your HA theme.

### 1a. The sensor (`configuration.yaml`, or a `packages/kitchen.yaml`)

```yaml
rest:
  - resource: http://192.168.78.187:3010/api/display/ha
    scan_interval: 300          # every 5 minutes, same as the wall display
    timeout: 10
    sensor:
      - name: Kitchen menu
        unique_id: kitchen_planner_menu
        value_template: "{{ value_json.state }}"   # e.g. "Noon: Rava Upma, Thengai Chutney"
        json_attributes:
          - date_label
          - now_slot
          - special_day
          - morning
          - noon
          - night
          - shopping_tomorrow
      - name: Kitchen shopping tomorrow
        unique_id: kitchen_planner_shopping_tomorrow
        value_template: "{{ value_json.shopping_tomorrow.count }}"
        unit_of_measurement: items
```

Restart Home Assistant (or *Developer tools → YAML → RESTful entities*). The two entities are `sensor.kitchen_menu` and `sensor.kitchen_shopping_tomorrow`.

### 1b. The menu card (Markdown card → *Show code editor*)

```yaml
type: markdown
title: Today’s menu
content: >-
  {% set s = 'sensor.kitchen_menu' %}
  {{ state_attr(s, 'date_label') }}{% if state_attr(s, 'special_day') %} · **{{ state_attr(s, 'special_day') }}**{% endif %}

  {% for slot, label in [('morning', 'Morning'), ('noon', 'Noon'), ('night', 'Night')] %}
  {% set meal = state_attr(s, slot) %}
  **{{ label }}**{% if state_attr(s, 'now_slot') == slot %} · *now*{% endif %}
  {% if meal and meal.dishes %}{% for d in meal.dishes %}
  - {{ d.ta }} · {{ d.en }}{% if d.eaten %} ✓{% endif %}
  {% endfor %}{% else %}
  - Nothing planned
  {% endif %}
  {% endfor %}
```

### 1c. A small "kitchen" entities card

```yaml
type: entities
title: Kitchen
entities:
  - entity: sensor.kitchen_menu
    name: Now
  - entity: sensor.kitchen_shopping_tomorrow
    name: Buy for tomorrow
  - type: attribute
    entity: sensor.kitchen_menu
    attribute: special_day
    name: Special day
```

### 1d. Optional: a 6 PM "buy for tomorrow" reminder

Only add this if you want it; the app itself sends no notifications.

```yaml
automation:
  - alias: Kitchen — buy for tomorrow
    trigger:
      - platform: time
        at: "18:00:00"
    condition:
      - condition: numeric_state
        entity_id: sensor.kitchen_shopping_tomorrow
        above: 0
    action:
      - service: notify.notify
        data:
          title: Buy for tomorrow
          message: "{{ state_attr('sensor.kitchen_menu', 'shopping_tomorrow').text_ta }}"
```

**On Predator, 2026-12-03 00:21 IST:** 1a went in as `~/homelab/homeassistant/packages/kitchen.yaml`, because HA there loads `packages: !include_dir_named packages`. HA merges a package's `rest:` list with the top-level `rest:` in `configuration.yaml`. `check_config` passed and HA was restarted. Both sensors report as expected. Every dashboard on this HA is UI-managed (storage mode; the Overview is auto-generated). 1b and 1c are pasted by hand: *Edit dashboard → Add card → Manual*. The existing **Kitchen** dashboard is the natural place for them. 1d was not added.

---

## Option 2 — The wall display inside a dashboard card

This is the app's own compact display page, with Tamil names in the app's fonts.

```yaml
type: iframe                    # "Webpage" card in the UI
url: http://192.168.78.187:3010/display?compact=1&theme=dark
aspect_ratio: 62%
```

- `theme=dark` or `theme=light` matches the dashboard (the full kiosk defaults to light).
- **LAN only.** The card loads the page in *your browser*, so it works when you open HA over plain `http` at home (PK's setup). A browser blocks an `http` page inside an `https` HA (Nabu Casa or a reverse proxy). Use Option 1 there.
- For a dedicated wall tablet, open `http://192.168.78.187:3010/display` full-screen instead. It is a four-column layout (morning, noon, night, buy for tomorrow) that fits 1280×800 without scrolling.

---

## What the feed contains (`GET /api/display/ha`)

| Field | Meaning |
|---|---|
| `state` | One line for the meal happening now (IST: rice meal until 1 PM, tiffin until 6:30 PM, then night). Max 250 characters (HA's state limit is 255). |
| `date`, `date_label` | Today in IST. |
| `now_slot` | `morning` / `noon` / `night`. |
| `special_day` | e.g. `Amavasai · no onion, no garlic`, or null. |
| `morning` / `noon` / `night` | `state` (`none`/`planned`/`partial`/`eaten`), `dishes` (`en`, `ta`, `eaten`, `planned`), `text_en`, `text_ta`. |
| `shopping_tomorrow` | `count`, `items` (`en`, `ta`, `for`), `text_en`, `text_ta`. Things already ticked "got it" are left out. Hand-added items are included. |

It needs no login and no editor identity, like the rest of `/api/display/*`. The response is `Cache-Control: no-store`.

## Troubleshooting

- **`unavailable` in HA:** HA can't reach Predator. Run the `curl` above from the HA host, check that the container is up (`curl localhost:3010/health` on Predator), and check the IP hasn't changed (consider a DHCP reservation).
- **Tamil shows as boxes in the Markdown card:** that device lacks a Tamil font. Current Android, iOS and desktop browsers include one. Option 2 always renders with the app's own font.

---

## The other direction: Special days from HA (2026-12-02)

The planner also *reads* from HA: Amavasai and the other special days come from the panchangam calendar `calendar.tmilll_kamakoti_drik_panchangam`, so they no longer need typing in. It needs a long-lived token in `~/homelab/kitchenplanner/.env`. Setup, rules and troubleshooting are in `docs/OPERATIONS.md` → "Special days from Home Assistant". The `/api/display/ha` sensor above then shows the day's special day (e.g. "Amavasai · no onion, no garlic") on the dashboard as before.

