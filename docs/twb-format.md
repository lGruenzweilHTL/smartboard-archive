# `.twb` whiteboard file format (TPV "iwbWhiteBoard" app)

Reverse-engineered from two sample exports:
`iwbWhiteBoard/twb/TpvBoard_2026_12_04_10_44_07.twb` (350,596 bytes, 1 page, 1,154 strokes, 40,365 points) and
`iwbWhiteBoard/twb/multipage.twb` (9,152 bytes, 2 pages, 5 strokes; renamed, the board's filename was not kept).
Decoding was checked by rendering the strokes and comparing them with the board's own JPG export.
The render matches.

## Layout

All integers are big-endian.

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | `uint32` total file size (350596) |
| 4 | 4 | `uint32` offset of JSON index (168673) |
| 8 | 4 | `uint32` always 0 in sample (reserved / version?) |
| 12 | n | PNG thumbnails, 360x202 RGBA, one per page, back to back. Offsets and lengths are in JSON `t` |
| 12+n | ... | Point blob: stroke points, packed back to back in drawing order |
| JSON offset | to EOF | UTF-8 JSON index |

## Point blob

Each point is 4 bytes: `uint16 x`, `uint16 y`, in units of 0.1 screen pixel.
The sample's screen-space range is x 0..3571.1, y 437.4..2115.0, which fits a 3840x2160 panel.
Values above 32767 occur (x up to 35711), so they are not `int16`.
A point just past the left or top edge wraps around: `multipage.twb` has x = 65535, meaning -0.1 px.
The parser reads values from 49152 (0xC000) up as negative (`raw - 65536`).
There is no pressure or per-point time data.

## JSON index

```jsonc
{
  "m": [[1,0,333.79,0,1,-7736.33,0,0,1]], // viewport matrices (3x3, row-major, Android Matrix order), one per page
  "j": [{                                  // page settings, one per page
    "b": -11309703,                        // background colour, signed ARGB int32 -> 0xFF536D79 (slate)
    "g": true, "q": 2,                     // probably grid/pattern on + pattern type (unconfirmed)
    "v": [{"k": false, "a": [{"v":0,"i":2}, {"v":0,"i":6}, ...]}],  // 1 entry per stroke of this page, i = 2+4n with n the stroke's index in r; meaning unknown (z-order or undo log?)
    "c": 0
  }],
  "i": [], "p": [], "s": [],               // empty in sample; likely images, pages/shapes, text
  "r": [                                   // strokes, in drawing order
    {
      "p": 7213,                           // byte offset of first point in file
      "l": 148,                            // byte length of points (points = l / 4)
      "c": -16777216,                      // colour, signed ARGB int32 (0xFF000000 black)
      "k": 5,                              // pen width in px (5 = pen, 18 = the thick orange bullets)
      "i": 0,                              // page index into j and m
      "level": 1152923300982899525,        // (1 << 60) | creation time in Unix ms
      "s": [{"d": false,                   // d: probably "deleted"/erased flag
             "m": [1,0,-7.91,0,1,982.97,0,0,1]}]  // stroke transform; translation = canvas scroll when drawn
    }
  ],
  "t": [{"n": 12, "e": 7201}]              // thumbnails, one per page: offset, length
}
```

### Coordinates

`world_x = x / 10 + m[2]`, `world_y = y / 10 + m[5]`, where `m` is the stroke's `s[0].m`.
All sample transforms are pure translations: the canvas only scrolls vertically, with no zoom or rotation.
A general decoder should still apply the full 3x3 matrix.
The sample's world bounds are x -224..3409, y 1002..9598.

### Pages

`j`, `m` and `t` hold one entry per page, in page order. A stroke's `i` is its page.
Strokes of all pages share one `r` list and one point blob, in drawing order.
Each page has its own canvas: page 2's coordinates overlap page 1's, so the renderer stacks the pages instead of drawing them in one space.
In `multipage.twb`, `m[0]` is the inverse of the last stroke's transform on page 1: the viewport is the canvas scroll at save time.

### Timestamps

`level & ((1 << 60) - 1)` is a Unix epoch time in milliseconds.
In the sample the strokes run from 2026-12-04 09:20:52 UTC to 10:41:33 UTC (10:20 to 11:41 local time).
The export filename `TpvBoard_2026_12_04_10_44_07` is the local export time.
Strokes in the blob are ordered by this time, so the drawing can be replayed in order.

## Other exports in the same folder

- `pics/TpvBoard_..._1.jpg`: 3840x7718 raster of the whole canvas, scaled to fit, 2.4 MB. The `_1` suffix is probably the page number.
- `pics/TpvBoard_...` (no extension): 0 bytes. Probably a placeholder.
- `pdf/TpvBoard_....pdf`: a PDF 1.4 wrapper around the same JPEG. It adds no vector data.
  The sample is **truncated**: it is 1,982,464 bytes, exactly 484 x 4096-byte clusters, and holds only 1,982,308 of 2,420,045 JPEG bytes.
  It has no xref or trailer, so the write was never finished (stick probably pulled before flush).

## Open questions (need more samples)

- Erased strokes: does the eraser set `d: true`, add new entries in `s`, or delete the stroke?
- What fills `i`, `p` and `s`: inserted images, shapes, text?
- Highlighter, or pen colours with alpha below 0xFF.
- Zoom: a non-1 scale in `m`.
