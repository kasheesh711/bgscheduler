#!/bin/bash
# One-command setup of the Ricoh hiring auto-print on the office Mac. Safe to run again: it keeps the key and the print ledger.
#   curl -fsSL https://raw.githubusercontent.com/kasheesh711/bgscheduler/main/scripts/hiring-autoprint-install.sh | bash
# It asks for the Mac's admin password once (to run without a login and to stop sleep) and the Ricoh user code if no preset has it.
set -euo pipefail
umask 077

REF="${1:-main}"
DIR="$HOME/.bgscheduler-hiring/assessment-print"
APP="$DIR/worker"
CONF="$DIR/print.env"
LABEL="com.begifted.hiring-autoprint"
DAEMON="/Library/LaunchDaemons/$LABEL.plist"
AGENT="$HOME/Library/LaunchAgents/$LABEL.plist"
CHECK="$HOME/Desktop/Check hiring printing.command"
# Pinned Node.js; sums from https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
NODE_VERSION="v24.22.3"
NODE_SHA_arm64="ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd"
NODE_SHA_x64="977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7"

stop() { printf '\n❌ %s\n' "$1" >&2; exit 1; }
ask() { read -r "$@" < /dev/tty; }

# 1. The Ricoh queue: by IP or Bonjour name (serial 583879964DC2), with the Ricoh driver. Same match as scripts/hiring-autoprint.ts.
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
echo "Ricoh print queue: $QUEUE"

# 2. The user code: from the config, then a saved "Ricoh Default" preset, otherwise ask once.
PRESET="$HOME/Library/Preferences/com.apple.print.custompresets.forprinter.$QUEUE.plist"
setting() { /usr/libexec/PlistBuddy -c "Print ':Ricoh Default:com.apple.print.preset.settings:com.ricoh.printsettings.$1'" "$PRESET" 2>/dev/null || true; }
CODE=""
[ -f "$CONF" ] && CODE="$(sed -n 's/^RICOH_USER_CODE=//p' "$CONF")"
[ -z "$CODE" ] && [[ "$(setting 11AEnableUserCode)" =~ ^[Tt]rue$ ]] && CODE="$(setting 11AUserCode)"
if ! [[ "$CODE" =~ ^[0-9]{1,8}$ ]]; then
  ask -s -p "Type the Ricoh user code (the number you enter to print), then press Return: " CODE; echo
  [[ "$CODE" =~ ^[0-9]{1,8}$ ]] || stop "The user code must be 1 to 8 digits."
fi

# 3. A private Node.js 24, so nothing is installed system-wide.
ARCH="$(uname -m)"; [ "$ARCH" = "x86_64" ] && ARCH="x64"
[ "$ARCH" = "arm64" ] || [ "$ARCH" = "x64" ] || stop "Unknown Mac processor: $ARCH."
NODE="$DIR/node/bin/node"
if [ "$("$NODE" -v 2>/dev/null || true)" != "$NODE_VERSION" ]; then
  echo "Downloading Node.js ${NODE_VERSION}..."
  mkdir -p "$DIR"
  TAR="$DIR/node.tar.gz"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-darwin-$ARCH.tar.gz" -o "$TAR"
  SHA_VAR="NODE_SHA_$ARCH"
  [ "$(shasum -a 256 "$TAR" | cut -d' ' -f1)" = "${!SHA_VAR}" ] || { rm -f "$TAR"; stop "The Node.js download did not match its checksum."; }
  rm -rf "$DIR/node"; mkdir -p "$DIR/node"
  tar -xzf "$TAR" -C "$DIR/node" --strip-components 1
  rm -f "$TAR"
fi
export PATH="$DIR/node/bin:$PATH"

# 4. The worker: only the print script and its two packages.
echo "Installing the print worker..."
mkdir -p "$APP"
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
# launchd opens the logs as root; create them first so they stay this user's files.
touch "$DIR/worker.log" "$DIR/worker-error.log"

RUN="\"$NODE\" \"$APP/node_modules/tsx/dist/cli.mjs\" \"$APP/hiring-autoprint.ts\" \"$CONF\""
printf '#!/bin/bash\n# Shows what would print today. Prints nothing.\n%s --dry-run\necho\nread -n 1 -p "Press any key to close."\n' "$RUN" > "$CHECK"
chmod 700 "$CHECK"

# 5. A system service that runs as this user without a login, and no sleep. Needs the admin password once.
PLIST="$DIR/$LABEL.plist"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>UserName</key><string>$(id -un)</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$APP/node_modules/tsx/dist/cli.mjs</string>
    <string>$APP/hiring-autoprint.ts</string>
    <string>$CONF</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>$HOME</string>
    <key>PATH</key><string>$DIR/node/bin:/usr/bin:/bin</string>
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
plutil -lint -s "$PLIST" || stop "The service file is not valid."

echo
echo "Next, macOS asks for this Mac's admin password (the one you use to install apps). It is not shown as you type."
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$AGENT"
sudo /usr/bin/install -m 644 -o root -g wheel "$PLIST" "$DAEMON" < /dev/tty
sudo /bin/launchctl bootout "system/$LABEL" 2>/dev/null || true
sudo /bin/launchctl bootstrap system "$DAEMON"
# Never sleep, keep the screen able to sleep, and start again after a power cut.
sudo /usr/bin/pmset -a sleep 0 disksleep 0 autorestart 1

echo
echo "✅ Installed. It checks at 08:29 and every 5 minutes, logged in or not, while this Mac is on."

# 6. The key goes into Vercel by hand; then check until the website answers.
if [ -n "$NEW_KEY" ]; then
  echo
  echo "Now copy this print key into Vercel:"
  echo
  echo "    $NEW_KEY"
  echo
  echo "  1. vercel.com > bgscheduler > Settings > Environment Variables"
  echo "  2. Name HIRING_PRINT_DEVICE_SECRET, paste the key, tick Production only, Save"
  echo "  3. Deployments > ⋯ on the top one > Redeploy, and wait until it says Ready"
fi
while :; do
  echo
  ask -p "Press Return to check the connection (or type q to stop): " ANSWER
  [ "$ANSWER" = "q" ] && break
  if eval "$RUN --dry-run"; then
    echo
    echo "✅ Connected. Above is what would print today. Tell Claude, so it can turn off the print job on Kevin's laptop."
    break
  fi
  echo "Not connected yet. HTTP 401 means the key in Vercel is different; HTTP 503 or 404 means the redeploy is not done."
done
echo "To check again later, double-click \"Check hiring printing\" on the Desktop. It prints nothing."
