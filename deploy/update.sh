#!/usr/bin/env bash
# Update an installed board archive (see install.sh). Run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/lGruenzweilHTL/smartboard-archive/main/deploy/update.sh | bash
#
# Pulls the code, rebuilds the web app when web/ changed, installs changed units and the Caddyfile,
# then runs the build once. Accounts, settings and data are never touched. Safe to run any time.
set -euo pipefail

APP=/opt/board-archive
NODE_MAJOR=24

say() { printf '\n==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

validate_caddy() { # quiet on success; prints Caddy's own error and stops on failure
  local out
  out=$(caddy validate --config "$APP/deploy/Caddyfile" --adapter caddyfile 2>&1) || {
    printf '%s\n' "$out" | grep -iE 'error' >&2
    die "the new Caddyfile does not validate; the running Caddy was left as it was"
  }
}

main() {
  [ "$(id -u)" = 0 ] || die "run as root"
  [ -d "$APP/.git" ] || die "$APP is not installed; run install.sh first"

  say "Code"
  local old new
  old=$(git -C "$APP" rev-parse HEAD)
  git -C "$APP" pull --ff-only
  new=$(git -C "$APP" rev-parse HEAD)
  if [ "$old" = "$new" ]; then echo "already up to date ($(git -C "$APP" log -1 --format='%h %s'))"
  else git -C "$APP" log --oneline "$old..$new"; fi
  changed() { [ "$old" != "$new" ] && ! git -C "$APP" diff --quiet "$old" "$new" -- "$@"; }

  local major
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  [ "$major" -ge "$NODE_MAJOR" ] || echo "warning: node $major is older than $NODE_MAJOR; the builder needs Node $NODE_MAJOR+" >&2

  say "Web app"
  if changed web || [ ! -f "$APP/web/dist/index.html" ]; then
    (cd "$APP/web" && npm ci --no-audit --no-fund && npm run build)
  else echo "unchanged"; fi

  say "Services"
  local f name reload=0 restart_dav=0
  for f in "$APP"/deploy/*.service "$APP"/deploy/*.timer; do
    name=$(basename "$f")
    if ! cmp -s "$f" "/etc/systemd/system/$name"; then
      cp "$f" /etc/systemd/system/ && echo "installed $name" && reload=1
      [ "$name" != rclone-webdav.service ] || restart_dav=1
    fi
  done
  if [ "$reload" = 1 ]; then systemctl daemon-reload; else echo "units unchanged"; fi
  [ "$restart_dav" = 0 ] || systemctl restart rclone-webdav.service

  if ! cmp -s "$APP/deploy/Caddyfile" /etc/caddy/Caddyfile; then
    validate_caddy
    cp "$APP/deploy/Caddyfile" /etc/caddy/Caddyfile
    systemctl restart caddy # not reload: the Caddyfile sets `admin off`
    echo "installed Caddyfile, caddy restarted"
  else echo "Caddyfile unchanged"; fi

  # New optional settings: variables in the example that build.env does not mention yet.
  local missing
  missing=$(grep -oE 'BOARD_[A-Z_]+' "$APP/deploy/build.env.example" | sort -u |
    while read -r v; do grep -q "$v" /etc/board-archive/build.env 2>/dev/null || echo "$v"; done)
  [ -z "$missing" ] || echo "new optional settings (see deploy/build.env.example): $(printf "%s" "$missing" | tr "\n" " ")"

  say "Build"
  # Copies the new web app into the site; rebuilds every class if the generated data changed.
  systemctl start board-archive-build.service
  journalctl -u board-archive-build -n 5 --no-pager -o cat || true
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8081/)
  echo "site without login: $code (expected 401)"
}

# Everything runs from main, called on the last line, so bash has read the whole script before
# it starts: `git pull` may replace this very file while it runs.
main "$@"
