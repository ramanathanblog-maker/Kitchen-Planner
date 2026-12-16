#!/bin/sh
# scripts/install-updater.sh — the ONE command-line step for in-app updates
# (PK 2026-12-16: "easy updates through the UI only"). After this, updates are
# Kitchen → Updates → Update now. Run once on Predator:
#
#   sudo sh ~/homelab/kitchenplanner/scripts/install-updater.sh
#
# It makes:
#   /srv/kitchenplanner/updates   where the app leaves an update request
#                                 (owned by the app's uid 999, group prakash, 2770)
#   /srv/kitchenplanner/status    where the updater writes what it knows (exists
#                                 already for the OneDrive uploader)
#   kitchen-updater.service/.timer  runs scripts/kitchen-updater.py every minute
#                                 as prakash (owns the checkout, in the docker group)
# Re-running it is harmless. Remove: sudo systemctl disable --now kitchen-updater.timer
set -eu

OWNER="${KU_OWNER:-prakash}"
HOMELAB="${KU_HOMELAB:-/home/$OWNER/homelab}"
REPO="$HOMELAB/kitchenplanner"
APP_UID=999

[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
[ -f "$REPO/scripts/kitchen-updater.py" ] || { echo "no checkout at $REPO" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is missing: sudo apt-get install -y python3" >&2; exit 1; }
id -nG "$OWNER" | grep -qw docker || { echo "$OWNER is not in the docker group" >&2; exit 1; }

install -d -o "$APP_UID" -g "$OWNER" -m 2770 /srv/kitchenplanner/updates
install -d -o "$OWNER" -g "$OWNER" -m 0755 /srv/kitchenplanner/status

cat > /etc/systemd/system/kitchen-updater.service <<EOF
[Unit]
Description=Kitchen Planner updater (Kitchen → Updates in the app)
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=$OWNER
Group=$OWNER
Environment=HOME=/home/$OWNER
Environment=KU_HOMELAB=$HOMELAB
ExecStart=/usr/bin/python3 $REPO/scripts/kitchen-updater.py
# a build takes a few minutes; never more than 20
TimeoutStartSec=1200
EOF

cat > /etc/systemd/system/kitchen-updater.timer <<'EOF'
[Unit]
Description=Check for Kitchen Planner update requests every minute

[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now kitchen-updater.timer
systemctl start kitchen-updater.service || true
echo "kitchen-updater installed. Status: systemctl list-timers kitchen-updater.timer; journalctl -u kitchen-updater -n 20"
[ -f /srv/kitchenplanner/status/update-status.json ] && sed -n '1,12p' /srv/kitchenplanner/status/update-status.json || true
