#!/usr/bin/env python3
"""
Regenerate src/icon.png for Zotero Voice Router — zero dependencies.

The glyph: a sound source on the left (node plus two incoming arcs) whose
trace reaches a router point and fans out to three destinations — voice in,
routes out. Rendered as signed-distance fields at 4x and box-averaged down,
so the edges are anti-aliased without a raster library.

Usage: python3 scripts/make-icon.py [size]   (default 96, as manifest.json asks)
"""

import math
import struct
import sys
import zlib

SIZE = int(sys.argv[1]) if len(sys.argv) > 1 else 96
SS = 4  # supersampling factor

# indigo -> violet, top to bottom
TOP = (0x4F, 0x46, 0xE5)
BOTTOM = (0x7C, 0x3A, 0xED)
WHITE = (0xFF, 0xFF, 0xFF)


def seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    len2 = dx * dx + dy * dy
    t = 0.0 if len2 == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / len2))
    cx, cy = x1 + t * dx, y1 + t * dy
    return math.hypot(px - cx, py - cy)


def rounded_rect_dist(px, py, half, radius):
    qx = abs(px) - (half - radius)
    qy = abs(py) - (half - radius)
    ax, ay = max(qx, 0.0), max(qy, 0.0)
    return math.hypot(ax, ay) + min(max(qx, qy), 0.0) - radius


def arc_dist(px, py, cx, cy, radius, a0, a1):
    # distance to a circular arc, in canvas units (cx, cy given)
    dx, dy = px - cx, py - cy
    d = math.hypot(dx, dy)
    ang = math.atan2(dy, dx)
    if a0 <= a1:
        inside = a0 <= ang <= a1
    else:
        inside = ang >= a0 or ang <= a1
    if inside:
        return abs(d - radius)
    # nearest endpoint
    ex0, ey0 = cx + radius * math.cos(a0), cy + radius * math.sin(a0)
    ex1, ey1 = cx + radius * math.cos(a1), cy + radius * math.sin(a1)
    return min(math.hypot(px - ex0, py - ey0), math.hypot(px - ex1, py - ey1))


def glyph_sdf(u, v):
    """Signed distance of the white glyph at canvas coordinates (u, v) in 0..96."""
    cx, cy = 48.0, 48.0
    # incoming sound arcs behind the source
    d = arc_dist(u, v, 26, 48, 13, math.radians(125), math.radians(235)) - 2.2
    d = min(d, arc_dist(u, v, 26, 48, 18, math.radians(125), math.radians(235)) - 2.2)
    # trace from the source to the router point
    d = min(d, seg_dist(u, v, 26, 48, 52, 48) - 3.0)
    # router node
    d = min(d, math.hypot(u - 52, v - 48) - 5.0)
    # three branches with destination dots
    for ey in (30, 48, 66):
        d = min(d, seg_dist(u, v, 52, 48, 76, ey) - 2.6)
        d = min(d, math.hypot(u - 76, v - ey) - 5.0)
    # source node
    d = min(d, math.hypot(u - 26, v - 48) - 6.5)
    return d


def glyph_sdf_norm(u, v, scale):
    return glyph_sdf(u / scale, v / scale) * scale


def background_sdf(u, v, scale):
    return rounded_rect_dist(u - 48 * scale, v - 48 * scale, 48 * scale, 20 * scale)


def main():
    n = SIZE * SS
    rows = []
    # One output pixel per final-pixel cell; each cell is resolved by
    # averaging an SS x SS grid of subpixel samples. Sample coordinates live
    # in supersampled space (0..n), which is what the SDF helpers expect —
    # the old code emitted an n x n image under a SIZE x SIZE header, and
    # every PNG decoder rejected it (icon silently missing in Zotero).
    for py in range(SIZE):
        row = bytearray()
        for px in range(SIZE):
            # 4x4 supersample
            r = g = b = a = 0.0
            for sy in range(SS):
                for sx in range(SS):
                    u = px * SS + sx + 0.5
                    v = py * SS + sy + 0.5
                    bg = background_sdf(u, v, SS)
                    if bg > 0.5:
                        continue
                    gl = glyph_sdf_norm(u, v, SS)
                    cov_g = max(0.0, min(1.0, 0.5 - gl))
                    t = v / n
                    cr = TOP[0] + (BOTTOM[0] - TOP[0]) * t
                    cg = TOP[1] + (BOTTOM[1] - TOP[1]) * t
                    cb = TOP[2] + (BOTTOM[2] - TOP[2]) * t
                    # glyph over background
                    cr = cr + (WHITE[0] - cr) * cov_g
                    cg = cg + (WHITE[1] - cg) * cov_g
                    cb = cb + (WHITE[2] - cb) * cov_g
                    cov_bg = max(0.0, min(1.0, 0.5 - bg))
                    a += cov_bg
                    r += cr * cov_bg
                    g += cg * cov_bg
                    b += cb * cov_bg
            cnt = SS * SS
            alpha = int(round(a / cnt))
            if alpha:
                row += bytes((int(round(r / a)), int(round(g / a)), int(round(b / a)), alpha))
            else:
                row += bytes((0, 0, 0, 0))
        rows.append(bytes(row))

    raw = b''.join(b'\x00' + row for row in rows)
    if len(raw) != SIZE * (1 + SIZE * 4):
        sys.exit(f'internal error: scanline data is {len(raw)} bytes, '
                 f'expected {SIZE * (1 + SIZE * 4)} for a {SIZE}x{SIZE} image')

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    out = sys.argv[2] if len(sys.argv) > 2 else 'src/icon.png'
    with open(out, 'wb') as f:
        f.write(png)
    print(out, len(png), 'bytes,', SIZE, 'x', SIZE)


if __name__ == '__main__':
    main()