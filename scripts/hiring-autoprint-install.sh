#!/bin/bash
# One-command setup of the Ricoh hiring auto-print on the office Mac. Safe to run again: it keeps the key and the print ledger.
#   curl -fsSL https://raw.githubusercontent.com/kasheesh711/bgscheduler/main/scripts/hiring-autoprint-install.sh | bash
set -euo pipefail
umask 077

REF="${1:-main}"
DIR="$HOME/.bgscheduler-hiring/assessment-print"
APP="$DIR/worker"
CONF="$DIR/print.env"
LABEL="com.begifted.hiring-autoprint"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
CHECK="$HOME/Desktop/Check hiring printing.command"

stop() { printf '\n❌ %s\n' "$1" >&2; exit 1; }

NODE="$(command -v node || true)"
[ -n "$NODE" ] || stop "Node.js is not installed. Install the LTS version from https://nodejs.org, then run this again."
[ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 24 ] || stop "Node.js is too old. Install the LTS version from https://nodejs.org, then run this again."

# The centre Ricoh IM C300, by IP or Bonjour name (serial 583879964DC2); same match as scripts/hiring-autoprint.ts.
RICOH='^device for [^ ]+: (ipps?://(192\.168\.0\.219|RNP583879964DC2\.local\.?)(:[0-9]+)?/|dnssd://RICOH%20IM%20C300%20%5B583879964DC2%5D\.)'
QUEUE="${PRINT_QUEUE:-}"; AIRPRINT=""
if [ -z "$QUEUE" ]; then
  while read -r line; do
    q="$(echo "$line" | sed -E 's/^device for ([^:]+): .*/\1/')"
    if lpoptions -p "$q" -l 2>/dev/null | grep -q '^RIUserCode'; then QUEUE="$q"; break; fi
    AIRPRINT="$q"
  done < <(LC_ALL=C lpstat -v 2>/dev/null | grep -E "$RICOH" || true)
fi
if [ -z "$QUEUE" ]; then
  [ -n "$AIRPRINT" ] && stop "This Mac has the Ricoh ($AIRPRINT) but without the Ricoh driver, so the Ricoh would refuse the job. Install the Ricoh IM C300 PostScript driver, add the printer again by IP (192.168.0.219, IPP, Ricoh driver), then run this again."
  stop "The Ricoh is not added on this Mac. Add it in System Settings > Printers & Scanners (IP tab, 192.168.0.219, IPP, Ricoh driver), then run this again."
fi
echo "Using the Ricoh print queue: $QUEUE"

# The user code: from the saved "Ricoh Default" preset if there is one, otherwise ask once.
PRESET="$HOME/Library/Preferences/com.apple.print.custompresets.forprinter.$QUEUE.plist"
setting() { /usr/libexec/PlistBuddy -c "Print ':Ricoh Default:com.apple.print.preset.settings:com.ricoh.printsettings.$1'" "$PRESET" 2>/dev/null || true; }
CODE=""
[ -f "$CONF" ] && CODE="$(sed -n 's/^RICOH_USER_CODE=//p' "$CONF")"
[ -z "$CODE" ] && [[ "$(setting 11AEnableUserCode)" =~ ^[Tt]rue$ ]] && CODE="$(setting 11AUserCode)"
if ! [[ "$CODE" =~ ^[0-9]{1,8}$ ]]; then
  read -r -s -p "Type the Ricoh user code (the number you enter to print), then press Return: " CODE < /dev/tty; echo
  [[ "$CODE" =~ ^[0-9]{1,8}$ ]] || stop "The user code must be 1 to 8 digits."
fi

echo "Installing the print worker…"
mkdir -p "$APP" "$HOME/Library/LaunchAgents"
curl -fsSL "https://raw.githubusercontent.com/kasheesh711/bgscheduler/$REF/scripts/hiring-autoprint.ts" -o "$APP/hiring-autoprint.ts"
cd "$APP"
[ -f package.json ] || echo '{ "private": true }' > package.json
npm install --silent --no-audit --no-fund --save-exact pdf-lib@1.17.1 tsx@4.21.0

NEW_KEY=""
KEY=""
[ -f "$CONF" ] && KEY="$(sed -n 's/^HIRING_PRINT_DEVICE_SECRET=//p' "$CONF")"
if [ -z "$KEY" ]; then KEY="$(openssl rand -hex 32)"; NEW_KEY="$KEY"; fi
printf 'HIRING_PRINT_DEVICE_SECRET=%s\nRICOH_USER_CODE=%s\nPRINT_QUEUE=%s\n' "$KEY" "$CODE" "$QUEUE" > "$CONF"
chmod 600 "$CONF"

RUN="\"$NODE\" \"$APP/node_modules/tsx/dist/cli.mjs\" \"$APP/hiring-autoprint.ts\" \"$CONF\""
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$APP/node_modules/tsx/dist/cli.mjs</string>
    <string>$APP/hiring-autoprint.ts</string>
    <string>$CONF</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$NODE"):/usr/bin:/bin</string>
    <key>TZ</key><string>Asia/Bangkok</string>
    <key>LC_ALL</key><string>C</string>
  </dict>
  <key>WorkingDirectory</key><string>$APP</string>
  <key>RunAtLoad</key><true/>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>29</integer></dict>
  <key>StartInterval</key><integer>300</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>$DIR/worker.log</string>
  <key>StandardErrorPath</key><string>$DIR/worker-error.log</string>
</dict>
</plist>
EOF

printf '#!/bin/bash\n# Shows what would print today. Prints nothing.\n%s --dry-run\necho\nread -n 1 -p "Press any key to close."\n' "$RUN" > "$CHECK"
chmod 700 "$CHECK"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo
echo "✅ Installed. It checks at 08:29 and every 5 minutes while this Mac is on and logged in."
if [ -n "$NEW_KEY" ]; then
  echo
  echo "Copy this print key into Vercel as HIRING_PRINT_DEVICE_SECRET (Production), then redeploy:"
  echo
  echo "    $NEW_KEY"
  echo
  echo "It is shown only now. It is saved in $CONF."
fi
echo "To test, double-click \"Check hiring printing\" on the Desktop. It prints nothing."
