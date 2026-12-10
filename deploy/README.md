# Deploying to CT 404 `board-archive`

Design and reasons: `docs/archive-spec.md`. Container creation itself is managed from the `proxmox` project.
Run as root in the container.

## Quick: one command each

```sh
# Install (fresh Debian 13 container; asks for the first class and three passwords). Safe to repeat.
curl -fsSL https://raw.githubusercontent.com/lGruenzweilHTL/smartboard-archive/main/deploy/install.sh | bash

# Update (pull, rebuild the web app if it changed, install changed units and Caddyfile, run the build)
curl -fsSL https://raw.githubusercontent.com/lGruenzweilHTL/smartboard-archive/main/deploy/update.sh | bash
```

`install.sh` and `update.sh` do what the sections below describe; read them before piping them into a root shell.
Accounts, settings and data are never overwritten. The central Caddy, the Proxmox firewall and the board's FolderSync stay manual (the install prints a reminder).

## By hand

```sh
# Packages: Node 24 LTS+ (e.g. from NodeSource), rclone, caddy, apache2-utils (for htpasswd), git
# Node 22 is enough for building the web app (it only needs Node for Vite).
apt install rclone caddy apache2-utils git

# Users and folders
groupadd --system boards
useradd --system --gid boards --no-create-home --shell /usr/sbin/nologin boards-dav
useradd --system --gid boards --no-create-home --shell /usr/sbin/nologin boards-build
install -d -o boards-dav   -g boards -m 2750 /srv/boards/inbox
install -d -o boards-build -g boards -m 0755 /srv/boards/store /srv/boards/site
install    -o boards-build -g boards -m 0644 /dev/null /srv/boards/hidden.txt

# Code. The builder has no dependencies; the web app needs a build (below).
git clone <repo> /opt/board-archive

# Web app: built once per deploy into /opt/board-archive/web/dist (the build service copies it into the site)
cd /opt/board-archive/web && npm ci && npm run build && cd -

# Settings (optional): every BOARD_* variable has a default, see the file
install -d -m 0750 -g boards /etc/board-archive
install -m 0640 -g boards /opt/board-archive/deploy/build.env.example /etc/board-archive/build.env
#   edit /etc/board-archive/build.env, uncomment what should differ from the default

# One WebDAV user per class (the user name is the folder name: lowercase letters, digits, dashes; not "lehrer")
htpasswd -B -c /etc/board-archive/htpasswd 4bhif   # -c only for the first class
chgrp boards /etc/board-archive/htpasswd && chmod 0640 /etc/board-archive/htpasswd

# Site logins: `lehrer` sees every class, any other name is a class account and sees only that class.
# Different passwords from the WebDAV ones (those stay on the board). The caddy service user must read it;
# if the file is missing, Caddy does not start (the site stays closed rather than open).
install -m 0640 -g caddy /dev/null /etc/board-archive/site-users.caddy
chmod o+x /etc/board-archive   # let caddy reach the file (the folder is 0750 group boards)
echo "lehrer $(caddy hash-password)" >> /etc/board-archive/site-users.caddy   # asks for the password
echo "4bhif  $(caddy hash-password)" >> /etc/board-archive/site-users.caddy

# Services
cp /opt/board-archive/deploy/*.service /opt/board-archive/deploy/*.timer /etc/systemd/system/
cp /opt/board-archive/deploy/Caddyfile /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now rclone-webdav.service board-archive-build.timer
systemctl restart caddy   # not reload: the Caddyfile sets `admin off`, which `caddy reload` needs
```

Then add the two sites from `central-Caddyfile.example` to the central Caddy (TLS and proxy only, no login there), and allow ports 8080 and 8081 only from 10.0.0.15 in the Proxmox firewall.
This is the last change on the central Caddy: accounts and classes are managed in the container.

## Upgrade

```sh
git -C /opt/board-archive pull
cd /opt/board-archive/web && npm ci && npm run build && cd -   # when web/ changed
cp /opt/board-archive/deploy/*.service /opt/board-archive/deploy/*.timer /etc/systemd/system/ && systemctl daemon-reload
cp /opt/board-archive/deploy/Caddyfile /etc/caddy/Caddyfile && systemctl restart caddy
```

The next timer run copies the new web app into the site (only changed files; old hashed assets are removed) and, if the release changed the generated data (`RENDERER_VERSION` in `src/archive/version.ts`), rebuilds every class. Nothing else to do.
New settings in `deploy/build.env.example` are optional; compare it with `/etc/board-archive/build.env`.

## Accounts

- **Add a class:** its WebDAV user (`htpasswd -B /etc/board-archive/htpasswd <class>`), its site login (`echo "<class> $(caddy hash-password)" >> /etc/board-archive/site-users.caddy`), then `systemctl restart caddy`. The board's FolderSync uploads into the folder of the WebDAV user.
- **Change a password:** replace the account's line in `site-users.caddy`, `systemctl restart caddy`.
- **Moving the login from the central Caddy** (upgrade from v1): deploy the new container Caddyfile and create `site-users.caddy` first, then remove `basic_auth` from `boards.<domain>` on the central Caddy. Until then visitors are asked twice.

## Settings

`/etc/board-archive/build.env` is loaded by the build service on every run (`EnvironmentFile=`). Lesson grouping, the time zone and chapter gaps are in there; see the file for each variable.
Do not pass settings as flags in the unit: a flag overrides the file.
An invalid value stops the run before anything is written; `journalctl -u board-archive-build` names the variable and the value.
Changing a value rebuilds every class on the next run (except `BOARD_SETTLE_SEC` and `BOARD_PARSE_GIVEUP_MIN`, which only steer ingest). No manual step.

## Checks

```sh
systemctl list-timers board-archive-build.timer
journalctl -u board-archive-build -n 50 --no-pager   # quiet unless something changed
T=lehrer:<password>; C=4bhif:<password>
curl -s -u $T http://127.0.0.1:8081/_status.json           # effective settings, warnings, broken files
curl -s -u $T http://127.0.0.1:8081/data/classes.json
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8081/                      # 401: login required
curl -s -o /dev/null -w '%{http_code}\n' -u $C http://127.0.0.1:8081/c/4bhif/        # 200: the app (fallback)
curl -s -o /dev/null -w '%{http_code}\n' -u $C http://127.0.0.1:8081/data/classes.json # 403: class accounts see only their class
curl -s -o /dev/null -w '%{http_code}\n' -u $T http://127.0.0.1:8081/data/nope        # 404, not the app
```

## Operations

- **Hide something:** add a line to `/srv/boards/hidden.txt`: `4bhif` (a class), `4bhif/2026-12-04_1020` (a lesson), or `4bhif/save:<file name without .twb>` (a save, excluded before lessons are built). The next run applies it; `store` keeps the original. A hidden lesson is left out of the feed and loses its picture; its strokes stay in the board's data files, hide the save to remove them.
- **Rebuild the site:** `rm -rf /srv/boards/site/*`; the next run rebuilds the data from `store` and copies the web app again.
- **Update the code:** see Upgrade. A change to the generated data must bump `RENDERER_VERSION` in `src/archive/version.ts`, which rebuilds every class.
- **Received time:** `store/<class>/<name>.meta.json` holds the upload's modification time as received (written once). It dates saves with a typed name.
