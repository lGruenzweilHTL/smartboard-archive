#!/usr/bin/env bash
# Install the board archive on a fresh Debian 13 container (CT 404). Run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/lGruenzweilHTL/smartboard-archive/main/deploy/install.sh | bash
#
# Asks for the first class and three passwords (upload, class login, teacher login).
# Safe to run again: existing users, folders, settings, accounts and the clone are kept.
# Afterwards, update with deploy/update.sh. Details: deploy/README.md.
#
# Environment (optional): REPO_URL, BRANCH, CLASS (skips the class question).
set -euo pipefail

REPO_URL=${REPO_URL:-https://github.com/lGruenzweilHTL/smartboard-archive.git}
BRANCH=${BRANCH:-main}
APP=/opt/board-archive
ETC=/etc/board-archive
SRV=/srv/boards
NODE_MAJOR=24
# Questions go to the terminal: when piped from curl, stdin is this script. Opened once, as fd 3, in main.
TTY=${TTY_INPUT:-/dev/tty}

say() { printf '\n==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

validate_caddy() { # quiet on success; prints Caddy's own error and stops on failure
  local out
  out=$(caddy validate --config "$APP/deploy/Caddyfile" --adapter caddyfile 2>&1) || {
    printf '%s\n' "$out" | grep -iE 'error' >&2
    die "the new Caddyfile does not validate; the running Caddy was left as it was"
  }
}

ask() { # prompt -> answer on stdout
  local answer
  printf '%s' "$1" >&2
  IFS= read -r answer <&3 || die "no terminal to ask: $1"
  printf '%s' "$answer"
}

ask_password() { # prompt -> password on stdout, asked twice, not echoed
  local a b
  while true; do
    printf '%s: ' "$1" >&2
    IFS= read -rs a <&3 || die "no terminal to ask for a password"
    printf '\n%s (again): ' "$1" >&2
    IFS= read -rs b <&3 || die "no terminal to ask for a password"
    printf '\n' >&2
    if [ -z "$a" ]; then echo "  empty, try again" >&2
    elif [ "$a" != "$b" ]; then echo "  different, try again" >&2
    else printf '%s\n' "$a"; return; fi
  done
}

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

main() {
  [ "$(id -u)" = 0 ] || die "run as root"
  . /etc/os-release
  [ "${ID:-}" = debian ] || echo "warning: tested on Debian 13, this is ${PRETTY_NAME:-unknown}" >&2

  say "Packages"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q ca-certificates curl git rclone caddy apache2-utils
  if [ "$(node_major)" -lt "$NODE_MAJOR" ]; then
    say "Node.js $NODE_MAJOR (NodeSource)"
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    apt-get install -y -q nodejs
  fi
  echo "node $(node --version), npm $(npm --version), $(caddy version | cut -d' ' -f1)"

  say "Users and folders"
  getent group boards >/dev/null || groupadd --system boards
  for u in boards-dav boards-build; do
    getent passwd "$u" >/dev/null || useradd --system --gid boards --no-create-home --shell /usr/sbin/nologin "$u"
  done
  install -d -o boards-dav -g boards -m 2750 "$SRV/inbox"
  install -d -o boards-build -g boards -m 0755 "$SRV/store" "$SRV/site"
  [ -e "$SRV/hidden.txt" ] || install -o boards-build -g boards -m 0644 /dev/null "$SRV/hidden.txt"

  say "Code"
  if [ -d "$APP/.git" ]; then
    echo "$APP exists, kept (update with deploy/update.sh)"
  else
    git clone --branch "$BRANCH" "$REPO_URL" "$APP"
  fi

  say "Web app"
  (cd "$APP/web" && npm ci --no-audit --no-fund && npm run build)

  say "Settings"
  install -d -m 0750 -g boards "$ETC"
  chmod o+x "$ETC" # caddy (another user) reads site-users.caddy in here; the folder stays unlistable
  if [ -e "$ETC/build.env" ]; then echo "$ETC/build.env exists, kept"
  else install -m 0640 -g boards "$APP/deploy/build.env.example" "$ETC/build.env"; fi

  say "Accounts"
  if [ -e "$ETC/htpasswd" ] && [ -e "$ETC/site-users.caddy" ]; then
    echo "$ETC/htpasswd and site-users.caddy exist, kept (add classes as in deploy/README.md)"
  else
    exec 3<"$TTY" || die "needs a terminal for the questions (run it interactively)"
    local class=${CLASS:-}
    while ! [[ "$class" =~ ^[a-z0-9-]+$ ]] || [ "$class" = lehrer ]; do
      [ -z "$class" ] || echo "  lowercase letters, digits and dashes only, not 'lehrer'" >&2
      class=$(ask "First class (folder and login name, e.g. 4bhif): ")
    done
    if [ ! -e "$ETC/htpasswd" ]; then
      ask_password "Upload password for '$class' (FolderSync on the board)" |
        htpasswd -B -i -c "$ETC/htpasswd" "$class"
      chgrp boards "$ETC/htpasswd" && chmod 0640 "$ETC/htpasswd"
    fi
    if [ ! -e "$ETC/site-users.caddy" ]; then
      # Hash into variables first: a failed hash stops the script before the file exists.
      local teacher_hash class_hash tmp
      teacher_hash=$(ask_password "Website password for the teacher login 'lehrer'" | caddy hash-password)
      class_hash=$(ask_password "Website password for the class login '$class'" | caddy hash-password)
      # shellcheck disable=SC2016 # literal $2: the bcrypt prefix
      [[ "$teacher_hash" == '$2'* && "$class_hash" == '$2'* ]] || die "caddy hash-password gave no bcrypt hash"
      tmp=$(mktemp "$ETC/.site-users.XXXXXX")
      printf 'lehrer %s\n%s %s\n' "$teacher_hash" "$class" "$class_hash" >"$tmp"
      chgrp caddy "$tmp" && chmod 0640 "$tmp"
      mv "$tmp" "$ETC/site-users.caddy"
    fi
  fi

  say "Services"
  validate_caddy
  cp "$APP"/deploy/*.service "$APP"/deploy/*.timer /etc/systemd/system/
  cp "$APP/deploy/Caddyfile" /etc/caddy/Caddyfile
  systemctl daemon-reload
  systemctl enable --now rclone-webdav.service board-archive-build.timer
  systemctl restart caddy # not reload: the Caddyfile sets `admin off`
  systemctl start board-archive-build.service

  say "Checks"
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8081/)
  echo "site without login: $code (expected 401)"
  systemctl is-active --quiet caddy rclone-webdav board-archive-build.timer && echo "services: active"

  cat <<'EOF'

Done. Still to do outside this container:
  - central Caddy (CT 912): add the two sites from deploy/central-Caddyfile.example (TLS and proxy only)
  - Proxmox firewall: allow ports 8080 and 8081 only from the central Caddy (10.0.0.15)
  - board: FolderSync uploads to https://boards-dav.<domain>/ with the class's upload login
Update later with:
  curl -fsSL https://raw.githubusercontent.com/lGruenzweilHTL/smartboard-archive/main/deploy/update.sh | bash
EOF
}

# Everything runs from main, called on the last line, so bash has read the whole script before it starts.
main "$@"
