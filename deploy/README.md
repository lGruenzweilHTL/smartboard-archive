# Deploying to CT 404 `board-archive`

Design and reasons: `docs/archive-spec.md`. Container creation itself is managed from the `proxmox` project.
Run as root in the container.

```sh
# Packages: Node 24 LTS+ (e.g. from NodeSource), rclone, caddy, apache2-utils (for htpasswd)
apt install rclone caddy apache2-utils git

# Users and folders
groupadd --system boards
useradd --system --gid boards --no-create-home --shell /usr/sbin/nologin boards-dav
useradd --system --gid boards --no-create-home --shell /usr/sbin/nologin boards-build
install -d -o boards-dav   -g boards -m 2750 /srv/boards/inbox
install -d -o boards-build -g boards -m 0755 /srv/boards/store /srv/boards/site
install    -o boards-build -g boards -m 0644 /dev/null /srv/boards/hidden.txt

# Code (no npm install needed at runtime: no dependencies)
git clone <repo> /opt/board-archive

# One WebDAV user per board
install -d -m 0750 -g boards /etc/board-archive
htpasswd -B -c /etc/board-archive/htpasswd r204   # -c only for the first board
chgrp boards /etc/board-archive/htpasswd && chmod 0640 /etc/board-archive/htpasswd

# Services
cp /opt/board-archive/deploy/*.service /opt/board-archive/deploy/*.timer /etc/systemd/system/
cp /opt/board-archive/deploy/Caddyfile /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now rclone-webdav.service board-archive-build.timer
systemctl restart caddy   # not reload: the Caddyfile sets `admin off`, which `caddy reload` needs
```

Then add the two sites from `central-Caddyfile.example` to the central Caddy, and allow ports 8080 and 8081 only from 10.0.0.15 in the Proxmox firewall.

## Checks

```sh
systemctl list-timers board-archive-build.timer
journalctl -u board-archive-build -n 50 --no-pager   # quiet unless something changed
curl -s http://127.0.0.1:8081/_status.json
```

## Operations

- **Hide a board:** add `r204/2026-12-04_104407` (one save), a bare ID, or `r204` (the whole board) to `/srv/boards/hidden.txt`. The next run deletes its pages; `store` keeps the original.
- **Rebuild the site:** `rm -rf /srv/boards/site/*`; the next run renders everything from `store`.
- **Update the code:** `git -C /opt/board-archive pull`. A change to the renderer's output must bump `RENDERER_VERSION` in `src/archive/catalog.ts`, which re-renders every board.
