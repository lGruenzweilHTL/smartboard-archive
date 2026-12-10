# Board archive: specification

Status: v2 draft. v1 (static pages per save, see `deploy/README.md`) is implemented; this spec replaces it.
Date: 2026-12-10. Assumptions **[A1]**…**[A9]** were checked against the samples of 2026-12-10; results in "Samples and assumptions", details in `docs/twb-format.md`.

## Goal

An archive for looking up past lessons. A teacher taps **Save** on the smartboard; within about a minute the lesson appears in its class's feed, titled with the name the teacher typed and dated by when it was drawn.
Opening it shows the lesson's pages and a timeline that replays it, with chapter markers and jumps.

Users in the first year: a few teachers and the class 4BHIF. Scope follows from that: small, few moving parts.

## Context and constraints

- **Board:** TPV-made Philips interactive display running Android, whiteboard app "iwbWhiteBoard". ADB access and APK installs are available.
- **What the board saves:** `iwbWhiteBoard/twb/<name>.twb` (format: `docs/twb-format.md`), plus a PDF and a JPG we ignore.
  The default name is `TpvBoard_<YYYY_MM_DD_HH_mm_ss>`; the teacher can type another name, which the app keeps as typed (no timestamp appended) **[A1]**.
- **How teachers use it:** many never clear the board. They add a new page for their lesson and save into the same file, so one file grows over many lessons.
- **Transport:** FolderSync uploads new `.twb` files over WebDAV. One board per class: the remote folder is the class name (`4bhif`).
- **Hosting:** Proxmox LXC CT 404 `board-archive` (10.0.0.27). The central Caddy (CT 912) terminates TLS; the container Caddy handles login.
- **Reuse:** `src/twb/` (parser and SVG renderer). Its API only grows (new fields); existing fields and functions keep their meaning.

## Design decisions

1. **No app server.** A build script turns `store` into data files; the website is a static single-page app that renders them in the browser.
2. **Three folders, three roles** (unchanged from v1): `inbox` (written by the board, untrusted), `store` (write-once archive of record), `site` (generated, rebuildable from `store` at any time).
3. **Builder: dependency-free Node script.** Node 24 LTS+ runs TypeScript directly. Tests use `node:test`.
4. **Frontend: Svelte + Vite**, built once per deploy into static files. Frontend packages are build-time only. Versions are pinned when the frontend is started.
5. **Login: Basic Auth on the container Caddy**, one teacher account (`lehrer`) and one account per class. Access is decided by path (`/c/<class>/`, `/data/<class>/`). The login lives in the repo's Caddyfile, so a deploy changes it without touching the central Caddy; Keycloak can replace it later with a Caddy-only change.
6. **Two hostnames** (unchanged): `boards.<domain>` for the site, `boards-dav.<domain>` for uploads.
7. **Poll every minute** with a systemd timer (unchanged).

## Concepts

| Term | Meaning |
|---|---|
| **Class** | A folder in `inbox` and `store`, lowercase `[a-z0-9-]`, for example `4bhif`. Also the login name of the class account. |
| **Save** | One `.twb` file as uploaded. Write-once in `store`. |
| **Stroke ID** | `<createdAt ms>-<hash8 of the first 4 points and point count>`, from the raw points (before the transform), so a move keeps the ID. Stable across saves **[A2]**. The time alone is not unique: 3 of 1,154 strokes in the sample share a time (two fingers), and the pieces of an erased-through stroke share their original's time. A shape's ID is `<createdAt ms>-<hash8 of type and d>`. |
| **Board** | A chain of saves of one class that continue each other: the same file saved again and again. Gives pages a stable identity. |
| **Lesson** | A stretch of drawing on a board, cut by gaps of more than 30 minutes. One feed entry. Shows only the pages drawn on during it. |
| **Chapter** | A pause of more than 2 minutes inside a lesson. A small marker on the timeline. |

### Boards

Within a class, in save order: save B continues save A if at least `BOARD_CONTINUE_SHARE` (default 0.5) of A's visible strokes appear in B (by stroke ID; a stroke replaced by its pieces counts as present).
B joins A's board; if B continues several, the most recent one. A save that continues nothing starts a new board (new file, or the board was cleared).
The filename plays no part here: a teacher who adds a page and saves under a new name stays on the same board, because the earlier pages are still in the file.

A page is identified by its board and its index in the newest save **[A6]**. A new page is appended at the end and deleting the last page removes it, so neither shifts other pages.
Deleting a page in the middle is untested; if it shifts later pages, index alone is not enough, and pages are matched by their strokes instead (a page continues the earlier page that holds most of its stroke IDs).

### Lessons

Take every stroke that appears in any save of the board, sorted by creation time. A new lesson starts at:

1. **A name change.** Two consecutive saves of the board, A then B, whose typed names differ (case and spacing ignored; a default `TpvBoard_…` name counts as "no name" and never differs).
   The boundary goes at the largest gap between two strokes from A's last stroke up to B's save time.
   This catches back-to-back lessons with a short break, which the gap rule cannot. Strokes a teacher adds after saving still land in the right lesson, because the boundary is the break, not the save.
   Switch: `BOARD_SPLIT_ON_NAME`.
2. **A long gap.** Two consecutive strokes more than `BOARD_LESSON_GAP_MIN` (default 30) minutes apart.
3. **A new day.** The local date changes between two strokes. Switch: `BOARD_SPLIT_ON_DATE`.

A double lesson with a short break and one name (or none) stays one lesson. Erasing or moving alone never starts a lesson: neither adds a creation time.
Without typed names, back-to-back lessons less than `BOARD_LESSON_GAP_MIN` apart merge into one. Teachers who want them apart should type a name.

Example: lesson 1 draws pages 1–2 and saves as "Integrale". After a 5-minute break the next teacher adds page 3 and saves as "Vektoren".
One board, two lessons: "Integrale" with pages 1–2, "Vektoren" with page 3 (pages 1–2 not shown, since nothing was drawn on them).

- **Span:** `start` is the first stroke. `end` is the later of the last stroke and the last save before the next lesson starts (for the newest lesson: its last save), because erasing and moving are only known at save times; the end view, thumbnail and PNG therefore include them. Splitting, chapters, page selection and the stroke count stay stroke-based; `lastStroke` keeps the drawing span (feed time range and length).
- **Pages:** the pages that got a new stroke during the lesson. Content from earlier lessons on those pages is shown dimmed (toggle). Pages the lesson never touched are not shown.
- **Lesson ID:** `<YYYY-MM-DD>_<HHmm>` of the first stroke, local time; `-2`, `-3` on a collision within the class.
- **Title:** the typed name of the newest save made during the lesson or before the next one starts. Default `TpvBoard_…` names give no title; the UI shows date and time (`Do, 4. Dez., 10:20`). The typed name is the filename stem; the file itself holds no name **[A1]**.
  A board saved under one name for weeks gives every lesson the same title; the date tells them apart.
- **Save time:** from the default filename if present (board clock, `BOARD_DEVICE_TZ`), else the file's modification time as received, recorded at ingest **[A3]**.

### Erasing and moves

The player needs, for each stroke, when it appeared and when (if ever) it vanished or moved.
Erasing and moving leave no time in the file, so both are known only to the save where they first show.

- **Erased strokes are dropped** from the file **[A4]**. A stroke in save k but missing from save k+1 vanished between the two. It is placed at save k+1's time and marked `approx`. Nothing finer: the player shows "approximately" at those points.
- **Erasing through a stroke splits it** **[A5]**: the original is replaced by pieces that keep its creation time, colour, width, page and transform; their points are contiguous runs of the original's.
  A stroke in save k+1 is a piece of a stroke in save k if it has the same creation time, colour, width and page and its points are a contiguous run of that stroke's points.
  The original vanishes and its pieces appear at save k+1's time (`approx`), so the replay draws the whole stroke at its creation time and swaps in the pieces at the save.
  Pieces first seen in a board's first save (original never seen) appear at their creation time.
- **Moves and rotations** with the selection tool append a full matrix to the stroke's transform history **[A6]**; the file's object list says which entry is current. The current matrix applies from the save where it first shows (`approx`); before that, the previous one. No animated moves.

### Images, shapes, text, annotation mode

- **Shapes** are in section `s` **[A7]**: type (`ShapeCylinder` sampled), two corner points, colour, width, page, creation time and a transform history like strokes. They join the stroke model (ID, appear, vanish, transform) and count as drawing for lessons and chapters.
  Known types are drawn from their parameters; an unknown type is drawn as its dashed bounding box and warned about. Each new type needs one sample with a known size.
- **Page backgrounds:** a colour, or a PNG stored inside the file (set from a screenshot). The builder writes the image as `bg-<page>.png` next to `board.json`; the page uses the newest save's background. In one sample the image was missing from the file although the thumbnail showed it; the page then falls back to its colour.
- **Pictures and text** (sections `i`, `p`) are dropped for now: inserting a picture was not found on the board. Items there are warned about, not drawn (as in v1).
- Annotation mode (drawing over the screen) is probably saved as a screenshot **[A8]**. Planned: FolderSync also uploads that folder to `inbox/<class>/annotations/`; each picture becomes a feed entry with zoom, no timeline. Rewritten once the samples are in.

## Configuration

Every value that decides grouping comes from the environment; the systemd unit loads `/etc/board-archive/build.env` (`EnvironmentFile=`).
A command-line flag of the same meaning overrides the environment (for tests and the local demo). Folder paths stay command-line flags, as in v1.

| Variable | Default | Effect |
|---|---|---|
| `BOARD_TZ` | `Europe/Vienna` | Time zone for local dates, lesson IDs and the day split |
| `BOARD_DEVICE_TZ` | `UTC` | Time zone of the board's clock, for the time in a default `TpvBoard_…` filename (the sample board runs on UTC) |
| `BOARD_CONTINUE_SHARE` | `0.5` | Share (0–1) of an earlier save's strokes a save must contain to continue its board |
| `BOARD_LESSON_GAP_MIN` | `30` | Drawing gap in minutes that starts a new lesson |
| `BOARD_SPLIT_ON_NAME` | `true` | A changed typed name starts a new lesson |
| `BOARD_SPLIT_ON_DATE` | `true` | A new local day starts a new lesson |
| `BOARD_CHAPTER_GAP_MIN` | `2` | Pause in minutes that makes a chapter marker; longer idle time is also collapsed on the timeline |
| `BOARD_SETTLE_SEC` | `10` | Ignore inbox files modified more recently than this |
| `BOARD_PARSE_GIVEUP_MIN` | `10` | After this long, a file that still fails to parse is reported as broken |

- An invalid value (not a number, out of range, not `true`/`false`) stops the run before anything is written, naming the variable and the value. A wrong value is never silently replaced by the default.
- The effective settings are logged once per run that changes something, and written to `_status.json`.
- Changing a setting changes the output, so the catalog's version check covers `RENDERER_VERSION` plus a hash of these settings. Editing `build.env` rebuilds every class on the next run; no manual step.

## Architecture

```
board (FolderSync) --HTTPS WebDAV--> central Caddy (boards-dav.<domain>) --> CT 404 :8080 rclone serve webdav --> /srv/boards/inbox/<class>/
                                     systemd timer, every minute --> build-site: inbox -> store -> site
browser --HTTPS--> central Caddy (boards.<domain>) --> CT 404 :8081 Caddy (basic_auth, file_server) --> /srv/boards/site
```

## Login

The container Caddy (`deploy/Caddyfile`) asks for a login on every request; the central Caddy only adds TLS and proxies.
Port 8081 is reachable only from the central Caddy (Proxmox firewall), so the login cannot be bypassed.

- **Accounts:** `/etc/board-archive/site-users.caddy` on the container, one line `<name> <bcrypt hash>` per account, imported into `basic_auth`. Not in git.
- **Teacher:** the account `lehrer` sees every class, the class list and the build status. No class folder may be called `lehrer`.
- **Class accounts:** any other name is a class (its folder name, e.g. `4bhif`) and sees the app, `/c/<name>/…` and `/data/<name>/…`, nothing else (403): no other class, no class list, no `_status.json`.
- **Path tricks** (`..`, `//`, backslashes) get 400 before the check, because Caddy matches the path uncleaned.
- `/whoami` answers the login name. The app uses it only to pick the start page: a class account, whose request for the class list is refused, goes straight to its class; the teacher gets the class picker. Access is always decided by Caddy.
- **Adding a class:** a folder name on the board, its WebDAV account, one line in `site-users.caddy`, `systemctl restart caddy`. The Caddyfile does not change.

Checked against Caddy 2.6.2 (Debian 13) and 2.11.2 in Docker: no login 401; teacher 200 everywhere; a class account 200 on its own pages and data, 403 on other classes, the class list and the status files; `..`, `%2e%2e`, `//` and `%2f` paths 400.

## Build pipeline: `build-site`

Each run is safe to repeat.

1. **Ingest** (as v1): scan `inbox/<class>/*.twb`, skip files younger than 10 seconds, parse, copy new or changed files into `store/<class>/` (temp name, rename; same name with new content gets a hash suffix).
   Also write `store/<class>/<stem>.meta.json` once, with the modification time as received. Never changed afterwards.
2. **Catalog:** rebuild each class with a new save (or all, after a `RENDERER_VERSION` bump or a settings change, see "Configuration"): boards, lessons, chapters, stroke appear/vanish times.
3. **Write board data** to `site/data/<class>/boards/<boardId>/`:
   - `board.json`: pages, stroke table, saves, lessons, chapters (below).
   - `points.bin`: all points, `Int32` local coordinates in 0.1 px (each stroke's matrix in `board.json` maps them to the page), little-endian, in stroke-table order. About 320 KB for the 40,000-point sample before compression.
   - `<lessonId>.svg`: the lesson's pages at its end. Used as the feed thumbnail and as the first paint before the player starts.
   - `<saveId>.twb`: hard link to the `store` copy, for download.
4. **Write** `site/data/<class>/index.json` (one entry per lesson, newest first), `site/data/classes.json`, `site/_status.json`.
5. **Hidden list** (as v1): `hidden.txt` takes a class, a lesson (`4bhif/2026-12-04_1020`) or a save (`4bhif/save:<stem>`).

Every file is written to a temp name and renamed; a board folder is written whole and swapped in.
A bad `.twb` never stops the run; a missing or unwritable `store` or `site` does (non-zero exit).

### `index.json` entry

```jsonc
{
  "id": "2026-12-04_1020",
  "board": "2026-11-12_0805",
  "title": "Vektoren",               // null for default filenames
  "start": 1796376052000, "end": 1796380893000,
  "strokes": 212,                    // drawn in this lesson
  "pages": [3, 4],                   // page indices shown
  "approx": false,                   // some erasing inferred
  "warnings": []
}
```

### `board.json`

```jsonc
{
  "pages": [{ "bg": "#536d79", "bgImage": "bg-0.png", "bounds": [x0, y0, x1, y1] }], // bgImage null without one
  "strokes": [                        // sorted by appear time
    { "page": 0, "color": "#000000ff", "width": 5,
      "appear": 1796376052000, "vanish": null, "approx": false,
      "first": 0, "count": 37, "bbox": [x0, y0, x1, y1],
      "moves": [{ "at": 1796380947000, "m": [a, b, c, d, e, f] }] } // matrix changes after the first save, approx; points are stored untransformed
  ],
  "shapes": [                         // same life fields as strokes
    { "page": 0, "type": "ShapeCylinder", "d": [x1, y1, x0, y0], "color": "#f69e3dff", "width": 18,
      "m": [a, b, c, d, e, f], "moves": [], "appear": 0, "vanish": null, "approx": false, "bbox": [x0, y0, x1, y1] }
  ],
  "saves": [{ "id": "…", "title": "Vektoren", "at": 1796380947000, "twb": "….twb" }],
  "lessons": [{ "id": "2026-12-04_1020", "start": 0, "end": 0, "pages": [3, 4] }],
  "chapters": [1796377200000]          // pause ends (> 2 min)
}
```

## Website

German UI. Static SPA (Svelte + Vite) with a fallback to `index.html` for client routes. Works on a phone and on the smartboard.

| Path | Content |
|---|---|
| `/` | Class picker (class list with the newest lesson's thumbnail). A class account goes straight to its class. |
| `/c/<class>/` | Feed with search, switch to calendar. |
| `/c/<class>/<lessonId>` | Player. |

### Feed

- Search box on top, filtering in the browser: titles and dates (`vektor`, `4.12.`, `dezember`, `KW 49`).
- Lessons newest first, grouped by calendar week (`KW 49 · 1.–5. Dez.`).
- Card: large thumbnail, title (or date and time), weekday and date, `10:20–11:41`, length, page count, a warning badge.

### Calendar

- Month grid; days with lessons show a count and the first lesson's thumbnail. Clicking a day filters the feed to it.
- Opens on the month of the newest lesson; arrows for previous and next month.

### Player

- Canvas from `board.json` and `points.bin`; zoom at the cursor, drag to pan, pinch on touch, fit with `0` or double-click (as v1's viewer).
- Page tabs for the lesson's pages; playback follows the page being drawn on.
- Opens at the end of the lesson. Earlier content on the same pages is dimmed (toggle "Früheres abblenden", default on).
- **Timeline** for this lesson only: chapter markers, save markers, idle gaps over 2 minutes collapsed to a short fixed width.
- **Controls:** play/pause (space), speed (by stroke, 10×, 60×), previous/next chapter (←/→), clock time of the playhead.
- **Downloads:** PNG of the lesson's end state (rendered in the browser, one image per page), the `.twb` of the last save in the lesson.
- Links to the previous and next lesson of the class.

## Code layout

```
src/twb/               parser and SVG renderer (extended for transform history, shapes, background images)
src/model/             pure TypeScript shared by builder and app (no Node or DOM imports):
  ids.ts boards.ts lessons.ts life.ts timeline.ts
src/archive/           ingest, catalog, data writers
scripts/build-site.ts  CLI entry point
web/                   Svelte + Vite app (own package.json, build-time dependencies only)
deploy/                systemd units, container Caddyfile (incl. login), central Caddy example (TLS + proxy only)
```

## Testing

- `node:test`, test first, for `src/twb/`, `src/model/`, `src/archive/`:
  - Stroke IDs stable across parses, unique for two-finger strokes.
  - Boards: continuation threshold, cleared board starts a new one.
  - Lessons: gap split, date change, double lesson with a 10-minute break stays one, a new page per lesson shows only that page, title choice, ID collisions.
  - Name split: back-to-back lessons 5 minutes apart with different names become two, boundary at the break even when the first teacher drew after saving; default names never split; each switch off restores the gap-only result.
  - Configuration: defaults, flag overrides env, each invalid value rejected with its name, a settings change triggers a rebuild.
  - Stroke life: vanish inferred between saves, split stroke matched to its original (`1a` → `1b`), move and rotation from the current history entry (`2`), shapes (`3`), page add and last-page delete (`6a` → `6b` → `6c`), background image (`imgundo`).
  - Timeline: collapsed gaps, state at time t, chapter navigation.
  - Builder end to end on the samples; hidden list; renderer bump rebuilds.
- A Playwright smoke test against `npm run demo`: feed loads, search filters, calendar day filters, player plays, chapter jump moves the playhead.

## Privacy

- The site can show student names: never public, always behind login.
- Replay shows erased content again. Accepted for teachers and the class; revisit before more classes join.

## Samples and assumptions

Checked 2026-12-10 against `1a`–`3`, `6a`–`6c` and `imgundo` (see `docs/twb-format.md`).

| # | Assumption | Result |
|---|---|---|
| A1 | The save dialog takes a typed name; the app may append a timestamp | **Confirmed, no timestamp.** The typed name is the filename as is; the file holds no name. |
| A2 | A stroke keeps its time and points across saves | **Confirmed** over four saves of one board and over a page add. Only the byte offset changes. |
| A3 | FolderSync keeps the file's modification time | **Open.** The samples were copied by hand. Check on the server after the first FolderSync upload. |
| A4 | Erased strokes stay in the file with `d: true`, or disappear | **Changed: they disappear.** No flag, no tombstone, no time. Vanish times are inferred between saves. |
| A5 | Point erasing splits a stroke | **Confirmed.** Pieces keep the original's time and transform; their points are contiguous runs of the original's. |
| A6 | Moves add entries to `s`; page indices stay stable when a page is added (and when one is deleted?) | **Confirmed for moves** (full matrix per move or rotation; the page's object list names the current entry) **and for adding and deleting the last page.** Deleting a middle page is still open; pages are matched by strokes if indices shift. |
| A7 | `i`/`p`/`s` hold pictures, shapes, text | **Changed:** `s` holds shapes (parametric, no points). Background images live in the page settings. Pictures were not found in the app and are dropped for now; `i`/`p` stay unknown. |
| A8 | Annotation mode saves a screenshot with the screen behind it | **Open,** no sample. The annotations section stays as planned until one exists. |
| A9 | Highlighter is a colour with alpha; zoom shows in `m` | **Zoom confirmed:** the viewport and strokes drawn while zoomed carry a scale. Highlighter still open. |

## Later (not planned now)

- Keycloak login (oauth2-proxy at the central Caddy, groups per class) once more classes use it.
- Vector PDF export.
- Board-wide timeline across lessons; animated moves; exact erase times.
- Handwriting OCR, editing on the website, deep links to a moment.

## Open decisions

1. **Thresholds:** the defaults in "Configuration". Check on a few weeks of real data, then adjust `build.env`.
2. **Hostnames:** real names for `boards.<domain>` and `boards-dav.<domain>`.
3. **Retention:** keep forever, or delete after some years (GDPR)?
4. **Backup scope:** exclude `site` from vzdump, at the cost of a rebuild after restore.
