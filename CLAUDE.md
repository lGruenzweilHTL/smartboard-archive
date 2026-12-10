# CLAUDE.md

Board archive: a teacher taps Save on a TPV/Philips smartboard ("iwbWhiteBoard" app), FolderSync uploads the `.twb` file over WebDAV, and a once-a-minute build turns it into a static, zoomable website.

Status: parser, renderer, model (`src/model/`), v2 build pipeline (`src/archive/`) and deploy files (`deploy/`) are implemented and tested; the Svelte app is in `web/`.
Still waiting on samples: eraser, images/text (sections `i`, `p`, `s`: warned, not rendered), version rule.

## Docs (read first)

- `docs/archive-spec.md`: the design (inbox/store/site folders, rclone WebDAV, container Caddy, systemd timer, `build-site` pipeline, website, code layout, tests, open decisions).
- `docs/twb-format.md`: reverse-engineered `.twb` format.
- Sample export in `iwbWhiteBoard/` (only `twb/` matters; PDF/JPG are ignored).

## Stack

- TypeScript run directly by Node (type stripping, no build step), ES modules, no runtime dependencies.
  `typescript` and `@types/node` are dev-only. Target runtime is Node 24 LTS+ (devbox has Node 22).
- Tests: `node:test`, test first.

## Commands

- Install: `npm ci`
- Test: `npm test`
- Typecheck: `npm run typecheck`
- Render one file: `npm run twb2svg -- <file.twb>` (see `scripts/twb2svg.ts` for arguments)
- Build: `npm run build-site -- --store <dir> --out <dir> [--inbox <dir>] [--hidden <file>] [--app <web/dist>]`. Settings come from `BOARD_*` variables; flags of the same meaning (`--tz`, `--continue-share`, `--lesson-gap-min`, ...) override them. Output goes to `<out>/data/`.
- Local demo: `npm run demo` (builds the samples as class `demo` into `out/`, with `web/dist` if built), then `npm run serve` (port 8090)
- Changing generated output: bump `RENDERER_VERSION` in `src/archive/version.ts`.

## Rules from the spec

- Keep the `src/twb/` API unchanged.
- `store` is write-once; `site` must always be rebuildable from `store`.
- Write outputs to a temp name and rename into place.
- A bad `.twb` never stops a build run; a missing/unwritable `store` or `site` does (non-zero exit).
- The site can show student names: never public without login.

## Deployment

Target: unprivileged Debian 13 LXC CT 404 `board-archive` on pve3, 10.0.0.27. WebDAV on :8080, site on :8081, both only reachable from the central Caddy (CT 912, 10.0.0.15), which only adds TLS; the site login is in `deploy/Caddyfile`. Container setup is managed from the `proxmox` project.
