#!/usr/bin/env bash
# Event Manager Cloud – Installation und Update auf einem Linux-VPS (Ubuntu/Debian)
#
#   tar xzf EventManager-Cloud.tar.gz && cd EventManager-Cloud && sudo bash cloud/install.sh
#
# Erneut ausführen = Update. Die Kundendaten in /var/lib/eventmanager bleiben erhalten.
set -euo pipefail

APP=/opt/eventmanager
DATA=/var/lib/eventmanager
USER_NAME=eventmanager
SERVICE=eventmanager-hub
HUB_PORT=8443
PORTS=4001:4999

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Bitte als root ausführen: bash cloud/install.sh"; exit 1; }
[ -f cloud/hub.js ] && [ -d web/dist ] || { echo "Bitte im entpackten Ordner EventManager-Cloud ausführen."; exit 1; }
command -v apt-get >/dev/null || { echo "Dieses Skript unterstützt Ubuntu und Debian."; exit 1; }

say "1/6  Node.js prüfen"
NODE_OK=0
if command -v node >/dev/null; then
  MAJOR=$(node -p 'process.versions.node.split(".")[0]')
  [ "$MAJOR" -ge 20 ] && NODE_OK=1
fi
if [ "$NODE_OK" -eq 0 ]; then
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

say "2/6  Benutzer und Ordner"
id "$USER_NAME" >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin "$USER_NAME"
mkdir -p "$APP" "$DATA"
chmod 700 "$DATA"
chown "$USER_NAME:$USER_NAME" "$DATA"

say "3/6  Programm kopieren"
systemctl stop "$SERVICE" 2>/dev/null || true
rm -rf "$APP/server" "$APP/cloud" "$APP/web"
cp -r server cloud package.json package-lock.json "$APP/"
mkdir -p "$APP/web" && cp -r web/dist "$APP/web/dist"
cd "$APP"
npm ci --omit=dev --no-audit --no-fund
chown -R root:root "$APP"
chmod -R a+rX "$APP"

say "4/6  Grundeinstellungen"
if [ ! -f "$DATA/hub.json" ] || ! grep -q '"publicHost": "[^"]' "$DATA/hub.json"; then
  GUESS=$(hostname -I 2>/dev/null | awk '{print $1}')
  read -r -p "Öffentliche IP-Adresse oder Domain dieses Servers [$GUESS]: " HOSTIN
  HOSTIN=${HOSTIN:-$GUESS}
  runuser -u "$USER_NAME" -- env EM_CLOUD_DATA="$DATA" node "$APP/cloud/hub.js" --configure --public-host "$HOSTIN" --port "$HUB_PORT"
fi
if ! grep -q '"passwordHash": "[^"]' "$DATA/hub.json" 2>/dev/null; then
  echo "Jetzt das Passwort für die Kundenverwaltung festlegen."
  runuser -u "$USER_NAME" -- env EM_CLOUD_DATA="$DATA" node "$APP/cloud/hub.js" --set-password
fi

say "5/6  Dienst einrichten"
cat > /etc/systemd/system/$SERVICE.service <<UNIT
[Unit]
Description=Event Manager Cloud (Kundenverwaltung und Kunden-Server)
After=network-online.target
Wants=network-online.target

[Service]
User=$USER_NAME
Group=$USER_NAME
Environment=NODE_ENV=production
Environment=EM_CLOUD_DATA=$DATA
WorkingDirectory=$APP
ExecStart=/usr/bin/env node $APP/cloud/hub.js
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=40
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now "$SERVICE"

say "6/6  Firewall"
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow "$HUB_PORT/tcp" >/dev/null
  ufw allow "$PORTS/tcp" >/dev/null
  echo "ufw: Port $HUB_PORT und $PORTS freigegeben."
else
  echo "ufw ist nicht aktiv. Falls dein Anbieter eine eigene Firewall hat (z. B. im Strato- oder Hetzner-Kundenmenü),"
  echo "dort TCP $HUB_PORT und ${PORTS/:/-} freigeben."
fi

HOSTSHOW=$(node -p "require('$DATA/hub.json').publicHost" 2>/dev/null || echo SERVER-IP)
say "Fertig."
echo "Kundenverwaltung:  https://$HOSTSHOW:$HUB_PORT"
echo "Der Browser warnt beim ersten Aufruf vor dem Zertifikat (selbst signiert) – einmal bestätigen."
echo "Status:   systemctl status $SERVICE"
echo "Protokoll: journalctl -u $SERVICE -f"
