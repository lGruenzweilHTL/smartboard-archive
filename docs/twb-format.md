# `.twb` whiteboard file format (TPV "iwbWhiteBoard" app)

Reverse-engineered from the sample exports in `iwbWhiteBoard/twb/`.
Decoding was checked by rendering the strokes and comparing them with the board's own JPG export and the thumbnails in the file.

| Sample | Pages | Content | What it shows |
|---|---|---|---|
| `TpvBoard_2026_12_04_10_44_07.twb` | 1 | 1,154 strokes, 40,365 points | A real lesson |
| `multipage.twb` | 2 | 5 strokes | Pages (renamed, the board's filename was not kept) |
| `1a.twb` | 1 | 3 strokes | Baseline for the erase test |
| `1b.twb` | 1 | 3 strokes | `1a` after erasing stroke 3 whole and cutting stroke 2 in half with the eraser; also zoomed in |
| `2.twb` | 1 | 3 strokes | `1b` after moving, then rotating stroke 1 |
| `3.twb` | 1 | 3 strokes, 1 shape | `2` plus an inserted cylinder shape |
| `imgundo.twb` | 1 | background image only | Page background set from a screenshot |
| `6a.twb` | 2 | 2 strokes | Two pages |
| `6b.twb` | 3 | 3 strokes | `6a` plus a third page |
| `6c.twb` | 2 | 2 strokes | `6b` with the third (last) page deleted: byte-identical to `6a` |

Names `1a` … `6c` were typed in the board's save dialog. The app saves the typed name as is, with no timestamp appended.
The name is not stored inside the file (`6a` and `6c` are byte-identical).

## Layout

All integers are big-endian.

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | `uint32` total file size |
| 4 | 4 | `uint32` offset of JSON index |
| 8 | 4 | `uint32` always 0 in all samples (reserved / version?) |
| 12 | n | PNG thumbnails, 360x202 RGBA, one per page, back to back. Offsets and lengths are in JSON `t` |
| … | … | Page background images (PNG), if any. Offsets and lengths are in JSON `j[].w` |
| … | … | Point blob: stroke points, packed back to back in drawing order |
| JSON offset | to EOF | UTF-8 JSON index |

Only `imgundo.twb` has a background image, and it has no strokes, so the order of background images and point blob is not confirmed.
A reader should use the offsets from the JSON, never the order.

Thumbnails show the page as it was on screen at save time (current zoom and scroll, background image included, toolbar included when it is part of the background screenshot).

## Point blob

Each point is 4 bytes: `uint16 x`, `uint16 y`, in units of 0.1 screen pixel.
The lesson sample's screen-space range is x 0..3571.1, y 437.4..2115.0, which fits a 3840x2160 panel.
Values above 32767 occur (x up to 35711), so they are not `int16`.
A point just past the left or top edge wraps around: `multipage.twb` has x = 65535, meaning -0.1 px.
The parser reads values from 49152 (0xC000) up as negative (`raw - 65536`).
There is no pressure or per-point time data.

## JSON index

```jsonc
{
  "m": [[1.031,0,-66.98,0,1.031,-254.37,0,0,1]], // viewport matrices (3x3, row-major, Android Matrix order), one per page
  "j": [{                                  // page settings, one per page
    "b": -11309703,                        // background colour, signed ARGB int32 -> 0xFF536D79 (slate)
    "g": true,                             // unknown, always true
    "q": 2,                                // background kind: 2 = plain colour, 3 = image in "w"
    "w": {                                 // only with q = 3: background image
      "absPath": "/storage/emulated/0/dash_shot.png", // path on the board, informational
      "width": 3840, "height": 2160,
      "bitIndex": 4512, "bitSize": 200370, // byte offset and length of the PNG in this file
      "typeForm": "image/png",
      "lruCacheKey": "..."
    },
    "v": [{"k": false,                     // unknown, always false (layer lock?)
           "a": [{"v":0,"i":2}, {"v":2,"i":6}, {"v":0,"i":3}]}], // objects on this page, bottom to top (below)
    "c": 0                                 // unknown, always 0
  }],
  "i": [], "p": [],                        // empty in all samples; probably images and one other object kind
  "s": [ /* shapes, see below */ ],
  "r": [                                   // strokes, in drawing order, all pages in one list
    {
      "p": 7213,                           // byte offset of first point in file
      "l": 148,                            // byte length of points (points = l / 4)
      "c": -16777216,                      // colour, signed ARGB int32 (0xFF000000 black)
      "k": 5,                              // pen width in px (5 = pen, 18 = the thick orange pen)
      "i": 0,                              // page index into j and m
      "level": 1152923300982899525,        // (1 << 60) | creation time in Unix ms
      "s": [                               // transform history, oldest first (below)
        {"d": false, "m": [1,0,-7.91,0,1,982.97,0,0,1]}
      ]
    }
  ],
  "t": [{"n": 12, "e": 7201}]              // thumbnails, one per page: offset, length
}
```

### Object list `j[].v[].a`

One entry per object on the page, in z-order (bottom first), which is also drawing order.

- `i = 4 * index + kind`: `index` is the object's position in its section, `kind` names the section.
  Seen: kind 2 = `r` (stroke), kind 3 = `s` (shape). Kinds 0 and 1 are probably `i` and `p`.
  Example from `3.twb`: `i` 2, 6, 10 are `r[0]`, `r[1]`, `r[2]`; `i` 3 is `s[0]`.
- `v` is the index of the object's current entry in its `s` history. In `2.twb` the moved and rotated stroke has 3 entries and `v = 2`.
  After an undo, `v` probably points to an earlier entry; untested. A reader takes `s[v]`, not the last entry.
- `j[].v` has had one entry in every sample. A second entry might be a second layer; untested.

### Transform history `s`

Strokes and shapes carry `s`, a list of `{d, m}`, oldest first.
The first entry is the transform when drawn. Each move or rotation with the selection tool appends one entry holding the **full** new matrix (not a delta).
`2.twb`, stroke 1: `s[0]` identity, `s[1]` translation (770.6, 14.5) after the move, `s[2]` a rotation of about 88° with translation (1018.5, 2165.6) after the rotation.
Entries carry no time: the file does not say when a move happened.
`d` is false in every entry of every sample; erasing does not set it (see "Erasing").

### Shapes `s`

```jsonc
{
  "t": "ShapeCylinder",                    // shape type; only the cylinder is sampled
  "d": [56, 1344.96, 1114.74, 797.70, 267.43], // [?, x1, y1, x0, y0] in local coordinates
  "n": [0, 56, 112, …, 3416],              // 62 values, step 56; unknown
  "c": -614851, "k": 18,                   // colour and line width, as for strokes
  "g": 0,                                  // unknown (fill?)
  "i": 0,                                  // page
  "level": 1152923301492904881,            // (1 << 60) | creation time in Unix ms
  "s": [{"d": false, "m": [0.9697,0,64.95,0,0.9697,246.66,0,0,1]}] // transform history, as for strokes
}
```

A shape has no points in the blob: it is drawn from its type and `d`.
For the cylinder, measured against the thumbnail: `x0`/`x1` are the left and right sides, `y0`/`y1` the centre lines of the top and bottom ellipses, and the ellipses' half-height is about 1/8 of the width.
`d[0]` (56) and `n` are unknown; they may describe a polygon approximation (56 segments?).
Other shape types (rectangle, ellipse, line, arrow …) need samples before they can be drawn.

## Coordinates

`world = s[v].m · (x / 10, y / 10, 1)`, where `s[v]` is the object's current transform.
The stroke's local coordinates are screen coordinates at draw time; its first transform is the inverse of the page viewport at that moment.

- **Scroll:** a translation (lesson sample: the canvas only scrolls vertically).
- **Zoom:** a scale. `1b.twb` was saved zoomed in: viewport `m` has scale 1.0313, and strokes drawn while zoomed (shape in `3.twb`, page 1 of `6a.twb`) start with scale 0.9697 = 1/1.0313.
- **Rotation:** after a rotation with the selection tool, the matrix has a rotation part (`2.twb`).

So a renderer must apply the full 3x3 matrix, not only its translation.

## Pages

`j`, `m` and `t` hold one entry per page, in page order. An object's `i` (in `r` and `s`) is its page.
Strokes of all pages share one `r` list and one point blob, in drawing order.
Each page has its own canvas: page 2's coordinates overlap page 1's, so the renderer stacks the pages instead of drawing them in one space.
The viewport `m` of a page is the canvas scroll and zoom at save time.

- **Adding a page** appends it at the end; earlier pages, their strokes and their indices are unchanged (`6a` → `6b`).
- **Deleting the last page** removes its entries from `j`, `m`, `t` and its strokes from `r`; the result equals the file before the page was added (`6b` → `6c`).
- **Deleting a page in the middle** is untested: whether later pages move down is still open.

## Backgrounds

`j[].b` is the page colour. With `q = 3` the page has a background image in `w`, a PNG stored inside the file (`imgundo.twb`: a 3840x2160 screenshot of the board).

Unexplained: in `6a`/`6b`, page 1's thumbnail shows that screenshot as background, but its JSON has `q = 2`, no `w` and colour `0xFF323A3D`.
Either the app drops the image when the page is not the current one, or the image was removed and the thumbnail is stale.
A renderer draws `w` when present, else `b`.

## Erasing

Erasing leaves no trace in the file. Checked with `1a` → `1b`:

- **A stroke erased whole is dropped** from `r` and from the page's object list. No `d: true`, no tombstone.
- **A stroke cut by the eraser** is replaced by its pieces. Each piece is a new `r` entry with the original's colour, width, page, `level` (creation time) and `s`.
  The pieces' points are contiguous runs of the original's points; the erased points are left out and no new points are added.
  In the sample, stroke 2 (70 points) became pieces of 36 and 30 points.
- Objects after the erased ones move down in `r` and in the object list.

A stroke ID made of `level` and the first points therefore matches the first piece to its original only by time; both pieces share the original's time.
Nothing says when the erasing happened.

## Timestamps

`level & ((1 << 60) - 1)` is a Unix epoch time in milliseconds, for strokes and shapes.
The top bits have been `1` in every object of every sample.
In the lesson sample the strokes run from 2026-12-04 09:20:52 UTC to 10:41:33 UTC (10:20 to 11:41 local time).
The default export filename `TpvBoard_2026_12_04_10_44_07` is the export time on the board's clock, which runs on UTC: 10:44:07 UTC is 2.5 minutes after the last stroke (read as Vienna time it would be an hour before it).
Strokes in the blob are ordered by this time, so the drawing can be replayed in order.
A stroke keeps its time and points across saves (`1a` → `1b` → `2` → `3`, `6a` → `6b`); only its byte offset `p` changes.

## Other exports in the same folder

- `pics/TpvBoard_..._1.jpg`: 3840x7718 raster of the whole canvas, scaled to fit, 2.4 MB. The `_1` suffix is probably the page number.
- `pics/TpvBoard_...` (no extension): 0 bytes. Probably a placeholder.
- `pdf/TpvBoard_....pdf`: a PDF 1.4 wrapper around the same JPEG. It adds no vector data.
  The sample is **truncated**: it is 1,982,464 bytes, exactly 484 x 4096-byte clusters, and holds only 1,982,308 of 2,420,045 JPEG bytes.
  It has no xref or trailer, so the write was never finished (stick probably pulled before flush).

## Open questions (need more samples)

- Deleting a page in the middle: do later pages and their objects' `i` move down?
- Undo after a move: does `v` point back into `s`, or is the entry removed?
- Other shape types, and the meaning of shape `d[0]`, `n` and `g`.
- What fills `i` and `p` (inserted pictures, text). Inserting a picture was not found in the app's menus.
- Background image missing from the JSON of a page whose thumbnail shows it (`6a`/`6b`, page 1).
- Highlighter, or pen colours with alpha below 0xFF.
- `j[].g`, `j[].c`, `j[].v[].k`, `s[].d`, the reserved header word.
