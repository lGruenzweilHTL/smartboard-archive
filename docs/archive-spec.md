# Board archive: specification

Status: v1 prototype implemented (see `deploy/README.md`); open decisions below still apply. Date: 2026-12-04.

## Goal

A teacher taps **Save** in the smartboard's whiteboard app. Within about a minute the board appears on a website as a dated, zoomable page. Nobody has to do anything by hand.

## Context and constraints

- **Board:** TPV-made Philips interactive display running Android, whiteboard app "iwbWhiteBoard".
  ADB access and APK installs are available.
- **What the board saves:** one Save writes `iwbWhiteBoard/twb/TpvBoard_<YYYY_MM_DD_HH_mm_ss>.twb`, plus a PDF and a JPG we ignore.
  The filename time is the board's local time. Format: `docs/twb-format.md`.
- **Transport:** FolderSync on the board uploads new `.twb` files over WebDAV (HTTPS) to our server.
  Email is dropped: it needs too many taps and only carries a PDF.
- **Hosting:** a dedicated Proxmox container (LXC) for this project, with Proxmox backups already enabled.
  An existing Caddy instance on another host terminates TLS for all public hostnames.
- **Reuse:** `src/twb/` (parser and SVG renderer, 21 passing tests) is the core and stays unchanged in API.

## Design decisions

1. **Static site, no app server.** A build script turns uploaded `.twb` files into HTML and SVG files.
   A web server only serves files. Nothing runs per request, so there is nothing to crash, patch or scale.
2. **Three folders, three roles.**
   - `inbox`: written by the board over WebDAV. The board can also delete here, so it is not trusted as storage.
   - `store`: immutable copies of every valid `.twb`, written only by the builder. This is the archive of record and what backups protect.
   - `site`: generated output. Can be deleted and rebuilt from `store` at any time.
3. **The container serves its own files; the central Caddy proxies.** The container runs a small Caddy (plain HTTP, LAN only) for the site and `rclone serve webdav` for uploads.
   The central Caddy adds TLS and viewer login and reverse-proxies to both.
   Rejected alternative: the central Caddy serving `site` directly through an NFS or bind mount.
   That couples the two containers and NFS in unprivileged LXC is fiddly.
4. **Two hostnames.** `boards.<domain>` for the site, `boards-dav.<domain>` for uploads.
   Each has its own auth, and a mistake in one site's config cannot expose the other.
   It also avoids WebDAV base-path quirks.
5. **Poll every minute instead of watching.** A systemd timer runs the build once a minute.
   `.path` units do not watch subfolders recursively, and a full scan of a few thousand files costs milliseconds.
6. **No runtime dependencies.** Node 24 LTS or newer runs the TypeScript directly (type stripping), as the tests already do.
   `typescript` and `@types/node` stay dev-only.

## Architecture

```
board (FolderSync) --HTTPS WebDAV--> central Caddy (boards-dav.<domain>) --HTTP--> container :8080  rclone serve webdav
                                                                                                  -> /srv/boards/inbox/<board>/*.twb
                                     systemd timer, every minute --> build-site
                                                                     inbox -> /srv/boards/store (copy, dedupe)
                                                                     store -> /srv/boards/site  (HTML, SVG)
browser ---------HTTPS-------------> central Caddy (boards.<domain>, login) --HTTP--> container :8081  Caddy file_server
                                                                                                  -> /srv/boards/site
```

## Container setup

Debian LXC, unprivileged.

| Component | Package | Runs as | Listens |
|---|---|---|---|
| WebDAV upload | `rclone` | `boards-dav` | `0.0.0.0:8080` |
| Site server | `caddy` | `caddy` | `0.0.0.0:8081` |
| Builder | `nodejs` (24 LTS+), this repo in `/opt/board-archive` | `boards-build` | none |

Folders and permissions:

| Path | Owner | Mode | Notes |
|---|---|---|---|
| `/srv/boards/inbox` | `boards-dav:boards` | `2750` | setgid so `boards-build` (group `boards`) can read new files |
| `/srv/boards/store` | `boards-build` | `0755` | never reachable over WebDAV |
| `/srv/boards/site` | `boards-build` | `0755` | read by `caddy` |
| `/srv/boards/hidden.txt` | `boards-build` | `0644` | board IDs to leave out of the site, one per line |

Firewall (Proxmox): allow 8080 and 8081 only from the central Caddy host.

### WebDAV: `rclone-webdav.service`

```ini
[Service]
User=boards-dav
UMask=0027
ExecStart=/usr/bin/rclone serve webdav /srv/boards/inbox \
  --addr 0.0.0.0:8080 --htpasswd /etc/board-archive/htpasswd
Restart=always
```

- One htpasswd user per board, created with `htpasswd -B`.
- Every board can see every board folder. Accepted for v1: boards are trusted devices. The board's credential can damage `inbox` but never `store`.

### Site server: container `Caddyfile`

```caddy
:8081 {
    root * /srv/boards/site
    encode zstd gzip
    file_server
    @original path *.twb
    header @original Cache-Control "public, max-age=31536000, immutable"
    header Cache-Control "no-cache"
}
```

HTML and SVG use `no-cache` and revalidate through the `ETag` and `Last-Modified` headers that `file_server` sends. Generated files can change when the renderer improves. Originals never change.

### Builder: `board-archive-build.service` and `.timer`

```ini
# .service
[Service]
Type=oneshot
User=boards-build
ExecStart=/usr/bin/node /opt/board-archive/scripts/build-site.ts \
  --inbox /srv/boards/inbox --store /srv/boards/store --out /srv/boards/site \
  --hidden /srv/boards/hidden.txt --tz Europe/Vienna

# .timer
[Timer]
OnCalendar=minutely
Persistent=true
```

A oneshot service never runs twice at once, so overlapping runs are impossible.
Logs go to journald.

### Central Caddy (example)

```caddy
boards.<domain> {
    basic_auth {                      # or forward_auth to an existing SSO
        lehrer <bcrypt hash from `caddy hash-password`>
    }
    reverse_proxy <container-ip>:8081
}

boards-dav.<domain> {
    reverse_proxy <container-ip>:8080  # rclone checks the board's password
}
```

The site may show student names. It must not be public without a login.

### Board: FolderSync

- Account: WebDAV, `https://boards-dav.<domain>/`, the board's user and password.
- Folder pair: local `/sdcard/iwbWhiteBoard/twb` to remote `/<board-name>/`, one-way to remote, instant sync plus a 15-minute schedule as a fallback.
  Do not delete source files.
- `<board-name>` is lowercase `[a-z0-9-]`, for example `r204`. It becomes part of the URL.
- ADB grants:
  ```
  adb shell appops set <package> MANAGE_EXTERNAL_STORAGE allow
  adb shell dumpsys deviceidle whitelist +<package>
  ```

## Build pipeline: `build-site`

Each run does the following, in order. It is safe to run any number of times.

1. **Scan `inbox`** for `<board>/*.twb`.
   Skip a file when `store` already holds a file with the same board, name and SHA-256.
2. **Wait for complete uploads.** Skip files modified less than 10 seconds ago.
   Then parse with `parseTwb`.
   A `TwbFormatError` on a recent file means "upload not finished; retry next run".
   If the file still fails after 10 minutes, log it and list it in `site/_status.json`.
3. **Copy to `store`** as `store/<board>/<stem>.twb`: write to a temporary name, then rename.
   A file in `store` is never modified again.
   If `store` already has the same name with different content, keep both and suffix the new copy with its hash prefix.
4. **Render each board** whose output is missing or was made by an older renderer version, into `site/b/<board>/<id>/`:
   - `board.svg`: `toSvg(doc)`.
   - `thumb.svg`: the same board with simplified strokes, small enough for the index page. Target under 100 KB; measure on the samples.
   - `board.twb`: hard link to the `store` copy, for download.
   - `meta.json`: see below.
   - `index.html`: the board page.
   Write into a temporary folder and rename it into place, so the web server never serves a half-written board.
5. **Group save versions** (provisional, see open questions).
   Files from the same board whose first stroke has the same `createdAt` are versions of one session.
   The index shows only the newest. Older versions are listed on its board page.
6. **Write the index** `site/index.html` from all `meta.json` files, leaving out IDs in `hidden.txt` and boards with no strokes.
   Write to a temporary file and rename it.
7. **Copy static assets** (`style.css`, `viewer.js`) with a content hash in the filename.

### IDs and times

- Board ID: `<YYYY-MM-DD>_<HHmmss>` from the filename, for example `2026-12-04_104407`. URL: `/b/r204/2026-12-04_104407/`.
- The filename time is already local wall-clock time and is shown as-is.
- If a filename does not match `TpvBoard_YYYY_MM_DD_HH_mm_ss`, fall back to the time of the last stroke and log a warning.
- Stroke times are Unix ms. They are converted to `--tz` (default `Europe/Vienna`) with `Intl.DateTimeFormat`.

### `meta.json`

```jsonc
{
  "board": "r204",
  "id": "2026-12-04_104407",
  "savedAt": "2026-12-04T10:44:07",   // local, from filename
  "drawnFrom": 1796376052000,          // first stroke, Unix ms
  "drawnTo": 1796380893000,            // last stroke
  "strokes": 1154,
  "sha256": "…",
  "renderer": 1,                       // bump when output changes; triggers re-render
  "warnings": [],                      // from parseTwb
  "versions": ["2026-12-04_101502"]    // older saves of the same session
}
```

## Website

Plain HTML and CSS, no framework, German UI text.
The only script is `viewer.js` on the board page.

| Path | Content |
|---|---|
| `/` | All boards, newest first, grouped by day. Each entry: thumbnail, board name, time drawn (`10:20–11:41`), warning badge if `warnings` is not empty. Thumbnails use `loading="lazy"`. One page holds everything; split by month once it passes about 2,000 boards. |
| `/b/<board>/<id>/` | The board at full width with zoom and pan. Board name, date, time drawn, stroke count, warnings. Download links for `.twb` and `.svg`. Links to the previous and next board of the same board name and to older versions. |
| `/_status.json` | Last build time, number of boards, files that failed to parse. For monitoring. |

`viewer.js`: mouse-wheel zoom at the cursor, drag to pan, pinch zoom and pan on touch, double-click or `0` to fit, `+` and `-` keys.
The SVG is loaded as `<img>` and moved with CSS transforms.
Replay by stroke time (`data-t`) is not in v1.

## Code layout

```
src/twb/              existing parser and SVG renderer
src/archive/ingest.ts scan inbox, stable-file check, copy into store, dedupe
src/archive/catalog.ts read store and meta, group versions, apply hidden list
src/archive/names.ts  board names, IDs and times from filenames
src/site/pages.ts     HTML templates for the index and board pages
src/site/thumb.ts     simplified thumbnail SVG
src/site/assets/      style.css, viewer.js
scripts/build-site.ts CLI entry point
deploy/               systemd units, container Caddyfile, central Caddy example
```

Errors:
- A file that cannot be parsed never stops the run. It is logged and listed in `_status.json`.
- A missing or unwritable `store` or `site` folder stops the run with a non-zero exit code. systemd shows the unit as failed.

## Testing

`node:test`, test first, as for `src/twb/`. Builder tests run against temporary folders.

- Filename parsing: valid names, invalid names and the fallback.
- Ingest: a new file, an identical re-upload, the same name with different content, a truncated file inside and outside the 10-minute window, a file modified less than 10 seconds ago.
- Rendering only what changed: an untouched board is not rewritten; bumping `renderer` re-renders it.
- Version grouping, the hidden list, boards with no strokes.
- HTML: escaping of board names and warnings, links, empty archive.
- Thumbnail: stays under the size target for the sample and keeps the board's bounds.
- End to end: run `build-site` on the samples in `iwbWhiteBoard/twb/` and check the output tree.

## Step 0: before implementing

Collect `.twb` samples from the board into `iwbWhiteBoard/twb/`:

1. A board with **several pages**. The parser reads only `j[0]` and `m[0]`, so this is the biggest risk.
2. A board that uses the **eraser**.
3. A board with the **highlighter** and a semi-transparent colour.
4. A board with an inserted **picture**, **text**, mind map or table (sections `i`, `p`, `s`).
5. The **same board saved twice**, with strokes added between the saves, to confirm the version rule.

Until multi-page support exists, the parser must warn when `j` or `m` has more than one entry. Today it silently renders page 1 only.

## Not in v1

- Handwriting OCR and search.
- Replay by stroke time.
- An admin page. Hiding is done by editing `hidden.txt`.
- Per-board WebDAV isolation.
- Rendering the PDF or JPG exports.

## Open decisions

1. **Version rule.** Is "same first-stroke time" the right test for "same session"? Confirm with sample 5.
2. **Login.** Basic auth with one shared teacher account, or `forward_auth` to an existing SSO?
3. **Hostnames.** The real names for `boards.<domain>` and `boards-dav.<domain>`.
4. **Retention.** Keep everything forever, or delete boards after some years? Teachers may draw student names, so GDPR may require a limit.
5. **Backup scope.** `site` can be rebuilt from `store`. Excluding it from vzdump (`--exclude-path`) saves backup space but makes a restore slower.
