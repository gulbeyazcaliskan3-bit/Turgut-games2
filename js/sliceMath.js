/**
 * PRISMA SLICE — Pure JavaScript Polygon Geometry & Slicing Engine
 * Handles arbitrary simple polygons (convex and concave), intersection raycasting,
 * ear-clipping triangulation, convex decomposition, and steel-beam blocking.
 * @module sliceMath
 */

export const MIN_SLICE_AREA = 60;
const MIN_SLICE_THICKNESS = 2.0; // 2 * area / perimeter >= 2.0px prevents degenerate needle slivers
const EPS = 1e-6;

/**
 * Computes signed area of a polygon (>0 for CCW in standard math, or <0 depending on Y-axis).
 * @param {Array<{x:number, y:number}>} pts
 * @returns {number}
 */
export function signedArea(pts) {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

/**
 * Computes absolute area of a polygon.
 * @param {Array<{x:number, y:number}>} pts
 * @returns {number}
 */
export function polygonArea(pts) {
  return Math.abs(signedArea(pts));
}

/**
 * Computes perimeter length of a polygon.
 * @param {Array<{x:number, y:number}>} pts
 * @returns {number}
 */
export function polygonPerimeter(pts) {
  let perim = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    perim += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return perim;
}

/**
 * Ensures vertices are ordered Counter-Clockwise (positive signed area in standard coords).
 * @param {Array<{x:number, y:number}>} pts
 * @returns {Array<{x:number, y:number}>}
 */
export function ensureCCW(pts) {
  const copy = pts.map((p) => ({ x: p.x, y: p.y }));
  if (signedArea(copy) < 0) {
    copy.reverse();
  }
  return copy;
}

/**
 * Computes centroid of a simple polygon using shoelace formula.
 * @param {Array<{x:number, y:number}>} pts
 * @returns {{x:number, y:number}}
 */
export function centroid(pts) {
  const n = pts.length;
  if (n === 0) return { x: 0, y: 0 };
  let cx = 0;
  let cy = 0;
  let a2 = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    const cross = p0.x * p1.y - p1.x * p0.y;
    a2 += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }
  if (Math.abs(a2) < EPS) {
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / n, y: sy / n };
  }
  const factor = 1 / (3 * a2);
  return { x: cx * factor, y: cy * factor };
}

/**
 * Removes near-duplicate consecutive vertices and collinear vertices while
 * preserving thin valid slivers down to 60 px^2.
 * @param {Array<{x:number, y:number}>} pts
 * @param {number} [minDist=0.18]
 * @returns {Array<{x:number, y:number}>}
 */
export function cleanPolygon(pts, minDist = 0.18) {
  if (!pts || pts.length < 3) return [];
  const deduped = [];
  const minDistSq = minDist * minDist;

  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    if (!Number.isFinite(curr.x) || !Number.isFinite(curr.y)) continue;
    if (deduped.length === 0) {
      deduped.push({ x: curr.x, y: curr.y });
    } else {
      const prev = deduped[deduped.length - 1];
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      if (dx * dx + dy * dy >= minDistSq) {
        deduped.push({ x: curr.x, y: curr.y });
      }
    }
  }

  if (deduped.length >= 2) {
    const first = deduped[0];
    const last = deduped[deduped.length - 1];
    const dx = first.x - last.x;
    const dy = first.y - last.y;
    if (dx * dx + dy * dy < minDistSq) {
      deduped.pop();
    }
  }

  if (deduped.length < 3) return [];

  // Remove only truly collinear vertices (preserve thin acute tips)
  const result = [];
  const n = deduped.length;
  for (let i = 0; i < n; i++) {
    const prev = deduped[(i - 1 + n) % n];
    const curr = deduped[i];
    const next = deduped[(i + 1) % n];
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const cross = Math.abs(v1x * v2y - v1y * v2x);
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 > EPS && len2 > EPS && cross / (len1 * len2) > 0.0008) {
      result.push(curr);
    }
  }

  const finalPts = result.length >= 3 ? result : deduped;
  return ensureCCW(finalPts);
}

/**
 * Standard ray-casting point-in-polygon check.
 * @param {{x:number, y:number}} pt
 * @param {Array<{x:number, y:number}>} pts
 * @returns {boolean}
 */
export function pointInPolygon(pt, pts) {
  let inside = false;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Segment-segment intersection between [p1, p2] and [q1, q2].
 * Returns { t, u, x, y } if intersecting within [0, 1], else null.
 */
export function segmentIntersection(p1, p2, q1, q2) {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = q2.x - q1.x;
  const sy = q2.y - q1.y;

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < EPS) return null;

  const qpx = q1.x - p1.x;
  const qpy = q1.y - p1.y;

  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
    const tc = Math.max(0, Math.min(1, t));
    const uc = Math.max(0, Math.min(1, u));
    return {
      t: tc,
      u: uc,
      x: p1.x + tc * rx,
      y: p1.y + tc * ry,
    };
  }
  return null;
}

/**
 * Checks if segment [a, b] intersects an axis-aligned or rotated rectangle (defined by polygon points).
 * Returns closest intersection parameter t in [0, 1] and point, or null.
 */
export function raycastPolygon(a, b, polyPts) {
  let best = null;
  const n = polyPts.length;
  for (let i = 0; i < n; i++) {
    const q1 = polyPts[i];
    const q2 = polyPts[(i + 1) % n];
    const hit = segmentIntersection(a, b, q1, q2);
    if (hit && (!best || hit.t < best.t)) {
      best = hit;
    }
  }
  if (!best && pointInPolygon(a, polyPts)) {
    return { t: 0, x: a.x, y: a.y };
  }
  return best;
}

/**
 * Builds an axis-aligned rectangle's 4 corners (or rotated rect corners).
 */
export function rectToPolygon(x, y, w, h, angle = 0) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];
  return corners.map((c) => ({
    x: x + c.x * cos - c.y * sin,
    y: y + c.x * sin + c.y * cos,
  }));
}

/**
 * Clips a slice segment [a, b] against a list of blocking polygons (e.g. Steel blocks).
 * If `a` starts inside a blocker, returns null (blocked).
 * Otherwise trims `b` to just before the first blocker hit.
 */
export function clipSegmentAgainstBlockers(a, b, blockerPolys) {
  let maxT = 1;
  let hitPoint = null;

  for (const poly of blockerPolys) {
    if (pointInPolygon(a, poly)) {
      return { blockedAll: true, end: { x: a.x, y: a.y }, hit: { x: a.x, y: a.y } };
    }
    const hit = raycastPolygon(a, b, poly);
    if (hit && hit.t < maxT) {
      maxT = hit.t;
      hitPoint = { x: hit.x, y: hit.y };
    }
  }

  if (hitPoint) {
    const safeT = Math.max(0, maxT - 0.002);
    return {
      blockedAll: false,
      clipped: true,
      end: {
        x: a.x + (b.x - a.x) * safeT,
        y: a.y + (b.y - a.y) * safeT,
      },
      hit: hitPoint,
    };
  }

  return {
    blockedAll: false,
    clipped: false,
    end: { x: b.x, y: b.y },
    hit: null,
  };
}

/**
 * Finds all distinct crossings of segment [cutA, cutB] with polygon edges.
 * Perturbs cut endpoints microscopically if a crossing lands squarely on a vertex
 * to avoid degenerate topology.
 */
function findPolygonCrossings(pts, cutA, cutB) {
  const n = pts.length;
  const hits = [];

  for (let i = 0; i < n; i++) {
    const v1 = pts[i];
    const v2 = pts[(i + 1) % n];
    const hit = segmentIntersection(cutA, cutB, v1, v2);
    if (hit) {
      // Deduplicate near-vertex hits where u ~ 1 on edge i and u ~ 0 on edge i+1
      const dup = hits.find(
        (h) => Math.hypot(h.x - hit.x, h.y - hit.y) < 0.75
      );
      if (!dup) {
        hits.push({
          edgeIdx: i,
          t: hit.t,
          u: hit.u,
          x: hit.x,
          y: hit.y,
        });
      }
    }
  }

  hits.sort((a, b) => a.t - b.t);
  return hits;
}

/**
 * Splits a single simple polygon along one interior chord (hitA -> hitB).
 * Returns [poly1, poly2].
 */
function splitByChord(pts, hitA, hitB) {
  const n = pts.length;
  const idxA = hitA.edgeIdx;
  const idxB = hitB.edgeIdx;

  // Walk Loop 1: hitA -> vertices after idxA up to idxB -> hitB -> back to hitA
  const loop1 = [{ x: hitA.x, y: hitA.y }];
  let cursor = (idxA + 1) % n;
  let guard = 0;
  while (cursor !== (idxB + 1) % n && guard <= n + 2) {
    loop1.push({ x: pts[cursor].x, y: pts[cursor].y });
    cursor = (cursor + 1) % n;
    guard++;
  }
  loop1.push({ x: hitB.x, y: hitB.y });

  // Walk Loop 2: hitB -> vertices after idxB up to idxA -> hitA -> back to hitB
  const loop2 = [{ x: hitB.x, y: hitB.y }];
  cursor = (idxB + 1) % n;
  guard = 0;
  while (cursor !== (idxA + 1) % n && guard <= n + 2) {
    loop2.push({ x: pts[cursor].x, y: pts[cursor].y });
    cursor = (cursor + 1) % n;
    guard++;
  }
  loop2.push({ x: hitA.x, y: hitA.y });

  return [
    ensureCCW(cleanPolygon(loop1, 0.15)),
    ensureCCW(cleanPolygon(loop2, 0.15)),
  ];
}

/**
 * Validates that a sliced polygon meets both area and minimum geometric thickness
 * so tiny 60 px^2 shards slice cleanly without degenerate needle slivers.
 */
function isValidSlicedPoly(poly, minArea) {
  if (!poly || poly.length < 3) return false;
  const area = polygonArea(poly);
  if (!Number.isFinite(area) || area < minArea) return false;
  const perim = polygonPerimeter(poly);
  if (!Number.isFinite(perim) || perim <= EPS) return false;
  const thickness = (2 * area) / perim;
  return thickness >= MIN_SLICE_THICKNESS;
}

/**
 * Slices a simple polygon (convex or concave) with segment [cutA, cutB].
 * Returns an array of resulting valid polygons (2+ if sliced, or empty [] if not sliced).
 * Preserves CCW winding order down to MIN_SLICE_AREA (60 px^2).
 *
 * @param {Array<{x:number, y:number}>} rawPts
 * @param {{x:number, y:number}} cutA
 * @param {{x:number, y:number}} cutB
 * @param {number} [minArea=MIN_SLICE_AREA]
 * @param {number} [depth=0]
 * @returns {Array<Array<{x:number, y:number}>>}
 */
export function slicePolygon(rawPts, cutA, cutB, minArea = MIN_SLICE_AREA, depth = 0) {
  if (!rawPts || rawPts.length < 3 || depth > 4) return [];
  const segLen = Math.hypot(cutB.x - cutA.x, cutB.y - cutA.y);
  if (segLen < 4) return [];

  const pts = ensureCCW(cleanPolygon(rawPts, 0.18));
  if (pts.length < 3) return [];

  // Nudge cut slightly perpendicular if a crossing falls right on a vertex
  let pA = { x: cutA.x, y: cutA.y };
  let pB = { x: cutB.x, y: cutB.y };
  let hits = findPolygonCrossings(pts, pA, pB);

  if (hits.some((h) => h.u < 0.015 || h.u > 0.985)) {
    const nx = -(cutB.y - cutA.y) / segLen;
    const ny = (cutB.x - cutA.x) / segLen;
    const nudgedA = { x: cutA.x + nx * 0.35, y: cutA.y + ny * 0.35 };
    const nudgedB = { x: cutB.x + nx * 0.35, y: cutB.y + ny * 0.35 };
    let nudgedHits = findPolygonCrossings(pts, nudgedA, nudgedB);
    if (nudgedHits.length >= 2) {
      pA = nudgedA;
      pB = nudgedB;
      hits = nudgedHits;
    } else {
      const altA = { x: cutA.x - nx * 0.35, y: cutA.y - ny * 0.35 };
      const altB = { x: cutB.x - nx * 0.35, y: cutB.y - ny * 0.35 };
      nudgedHits = findPolygonCrossings(pts, altA, altB);
      if (nudgedHits.length >= 2) {
        pA = altA;
        pB = altB;
        hits = nudgedHits;
      }
    }
  }

  // Must cross at least twice to split a polygon
  if (hits.length < 2) return [];

  // Find first valid interior chord (midpoint strictly inside polygon)
  let chordPair = null;
  for (let i = 0; i < hits.length - 1; i++) {
    const h1 = hits[i];
    const h2 = hits[i + 1];
    if (h1.edgeIdx === h2.edgeIdx) continue;
    const mid = { x: (h1.x + h2.x) * 0.5, y: (h1.y + h2.y) * 0.5 };
    if (pointInPolygon(mid, pts)) {
      chordPair = [h1, h2];
      break;
    }
  }

  if (!chordPair) return [];

  const [poly1, poly2] = splitByChord(pts, chordPair[0], chordPair[1]);

  if (!isValidSlicedPoly(poly1, minArea) || !isValidSlicedPoly(poly2, minArea)) {
    return [];
  }

  // If the cut crossed more than 2 times (concave shape like U or Star),
  // recursively split any child polygon that still has remaining crossings.
  const results = [];
  for (const child of [poly1, poly2]) {
    if (hits.length > 2) {
      const subSlices = slicePolygon(child, pA, pB, minArea, depth + 1);
      if (subSlices.length >= 2) {
        results.push(...subSlices);
        continue;
      }
    }
    results.push(ensureCCW(child));
  }

  return results;
}

/**
 * Checks whether a polygon is convex (assuming CCW order).
 */
export function isConvex(rawPts) {
  const pts = ensureCCW(rawPts);
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const c = pts[(i + 2) % n];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross < -EPS) return false;
  }
  return true;
}

function pointInTriangle(p, a, b, c) {
  const cross1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const cross2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  const cross3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  return cross1 >= -EPS && cross2 >= -EPS && cross3 >= -EPS;
}

/**
 * Ear-clipping triangulation for any simple polygon (convex or concave).
 * Returns array of triangles, each with 3 vertices in CCW order.
 */
export function earClip(rawPts) {
  const pts = ensureCCW(cleanPolygon(rawPts, 0.18));
  if (pts.length < 3) return [];
  if (pts.length === 3) return [pts];

  const remaining = pts.map((p) => ({ x: p.x, y: p.y }));
  const triangles = [];
  let safety = remaining.length * remaining.length;

  while (remaining.length > 3 && safety > 0) {
    safety--;
    let earFound = false;
    const n = remaining.length;

    for (let i = 0; i < n; i++) {
      const prev = remaining[(i - 1 + n) % n];
      const curr = remaining[i];
      const next = remaining[(i + 1) % n];

      const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
      if (cross <= EPS) continue;

      let containsOther = false;
      for (let j = 0; j < n; j++) {
        if (j === (i - 1 + n) % n || j === i || j === (i + 1) % n) continue;
        if (pointInTriangle(remaining[j], prev, curr, next)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        const tri = ensureCCW([
          { x: prev.x, y: prev.y },
          { x: curr.x, y: curr.y },
          { x: next.x, y: next.y },
        ]);
        if (polygonArea(tri) > 0.5) {
          triangles.push(tri);
        }
        remaining.splice(i, 1);
        earFound = true;
        break;
      }
    }

    if (!earFound) break;
  }

  if (remaining.length === 3) {
    const tail = ensureCCW(remaining);
    if (polygonArea(tail) > 0.5) {
      triangles.push(tail);
    }
  }
  return triangles;
}

/**
 * Decomposes any simple polygon into convex sub-polygons for accurate Matter.js
 * concave collision physics without external poly-decomp dependencies.
 */
export function toConvexParts(rawPts) {
  const pts = ensureCCW(cleanPolygon(rawPts, 0.18));
  if (pts.length < 3) return [];
  if (isConvex(pts)) return [pts];
  const tris = earClip(pts);
  return tris.length > 0 ? tris.map((tri) => ensureCCW(tri)) : [pts];
}

/**
 * Helper to generate regular n-gon centered at (cx, cy).
 */
export function makeRegularPolygon(cx, cy, radius, sides, angleOffset = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = angleOffset + (i * Math.PI * 2) / sides;
    pts.push({
      x: cx + Math.cos(a) * radius,
      y: cy + Math.sin(a) * radius,
    });
  }
  return ensureCCW(pts);
}

/**
 * Helper to generate a 4-point or 5-point concave crystal star/chevron centered at (cx, cy).
 */
export function makeStarPolygon(cx, cy, outerR, innerR, points = 4, angleOffset = -Math.PI / 2) {
  const pts = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = angleOffset + (i * Math.PI * 2) / total;
    pts.push({
      x: cx + Math.cos(a) * r,
      y: cy + Math.sin(a) * r,
    });
  }
  return ensureCCW(pts);
}

/**
 * Returns true if segment [cutA, cutB] crosses or enters a polygon.
 */
export function segmentIntersectsPolygon(cutA, cutB, polyPts) {
  if (!polyPts || polyPts.length < 3) return false;
  if (pointInPolygon(cutA, polyPts) || pointInPolygon(cutB, polyPts)) return true;
  const hits = findPolygonCrossings(polyPts, cutA, cutB);
  return hits.length >= 2;
}

/**
 * Generates authentic multi-branch jagged crack lines in local block coordinates
 * based on a slice angle or impact center.
 */
export function generateIceCrackLines(w, h, cutAngle = 0.35) {
  const hw = w * 0.48;
  const hh = h * 0.46;
  const cos = Math.cos(cutAngle);
  const sin = Math.sin(cutAngle);
  const lines = [];

  // Primary jagged fracture spanning across the cut vector
  const steps = 6;
  const primary = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 - 1;
    const jitter = i === 0 || i === steps ? 0 : Math.sin(i * 2.7 + cutAngle) * Math.min(hw, hh) * 0.28;
    const px = Math.max(-hw, Math.min(hw, t * hw * cos - jitter * sin));
    const py = Math.max(-hh, Math.min(hh, t * hh * sin + jitter * cos));
    primary.push({ x: px, y: py });
  }
  lines.push(primary);

  // Secondary radiating stress branches
  const branches = [
    [
      { x: primary[2].x, y: primary[2].y },
      { x: primary[2].x * 0.4, y: -hh * 0.92 },
    ],
    [
      { x: primary[4].x, y: primary[4].y },
      { x: primary[4].x * 0.55, y: hh * 0.92 },
    ],
    [
      { x: 0, y: 0 },
      { x: -hw * 0.65, y: hh * 0.55 },
    ],
    [
      { x: 0, y: 0 },
      { x: hw * 0.68, y: -hh * 0.52 },
    ],
  ];
  lines.push(...branches);
  return lines;
}

/**
 * Computes realistic cut-induced linear impulse and lever-arm torque for a
 * crystal shard produced by slicing a parent polygon along [cutA, cutB].
 *
 * - Off-center leverage: slicing near the right end tips the heavier left body
 *   naturally downward/counter-clockwise around its offset center of mass.
 * - Swipe velocity transfer: fast diagonal or angled cuts impart directional
 *   billiard momentum along the blade gesture so players can bank shots.
 * - Normal separation: gentle perpendicular impulse separates halves cleanly
 *   with zero artificial magnetic pull.
 *
 * @param {object} params
 * @param {{x:number, y:number}} params.pieceCentroid
 * @param {{x:number, y:number}} params.parentCentroid
 * @param {{x:number, y:number}} params.cutMid
 * @param {{x:number, y:number}} params.cutDir
 * @param {{x:number, y:number}} params.cutNormal
 * @param {number} params.pieceArea
 * @param {number} params.parentArea
 * @param {{vx:number, vy:number}|null} [params.swipeVelocity=null]
 * @returns {{vx:number, vy:number, angVel:number, side:number, areaFraction:number, swipeTransferred:boolean}}
 */
export function computeSliceMomentumAndTorque({
  pieceCentroid,
  parentCentroid,
  cutMid,
  cutDir,
  cutNormal,
  pieceArea,
  parentArea,
  swipeVelocity = null,
}) {
  const safeParentArea = Math.max(MIN_SLICE_AREA, parentArea || pieceArea || 4200);
  const areaFraction = Math.max(0.08, Math.min(0.95, pieceArea / safeParentArea));
  const sizeRatio = Math.max(0.14, Math.min(2.6, pieceArea / 4200));
  const invMass = 1 / Math.sqrt(sizeRatio);

  // Determine which half-space of the cut chord holds this shard
  const signedDist =
    (pieceCentroid.x - cutMid.x) * cutNormal.x +
    (pieceCentroid.y - cutMid.y) * cutNormal.y;
  const side = signedDist >= 0 ? 1 : -1;

  // Momentum conservation bias: smaller severed shards kick away quicker
  const balanceFactor = Math.max(0.45, Math.min(1.85, (1 - areaFraction) * 2.0));

  // 1. Perpendicular separation impulse (crisp split without explosive overshoot)
  const sepSpeed = Math.min(2.7, 1.38 * invMass * (0.65 + balanceFactor * 0.45));
  let vx = cutNormal.x * side * sepSpeed;
  let vy = cutNormal.y * side * sepSpeed * 0.78;

  // 2. Controlled swipe-velocity billiard transfer along blade vector
  let swipeSpeed = 0;
  let svx = 0;
  let svy = 0;
  if (
    swipeVelocity &&
    Number.isFinite(swipeVelocity.vx) &&
    Number.isFinite(swipeVelocity.vy)
  ) {
    swipeSpeed = Math.hypot(swipeVelocity.vx, swipeVelocity.vy);
    if (swipeSpeed > 80) {
      const clamped = Math.min(1, swipeSpeed / 1400);
      const billiardMag = clamped * 2.25 * invMass * (0.6 + 0.55 * (1 - areaFraction));
      svx = (swipeVelocity.vx / swipeSpeed) * billiardMag;
      svy = (swipeVelocity.vy / swipeSpeed) * billiardMag * 0.85;
      vx += svx;
      vy += svy;
    }
  }

  // 3. Lever-arm tipping torque: 2D cross product r × J plus CoM overhang bias
  // In Canvas coordinates (X right, Y down): angVel < 0 rotates CCW (left side drops down),
  // angVel > 0 rotates CW (right side drops down).
  const rx = pieceCentroid.x - parentCentroid.x;
  const ry = pieceCentroid.y - parentCentroid.y;

  const cutOffsetX = cutMid.x - parentCentroid.x;
  const cutOffsetY = cutMid.y - parentCentroid.y;
  const radiusScale = Math.max(24, Math.sqrt(safeParentArea) * 0.65);
  const leverNorm = Math.min(1.2, Math.hypot(cutOffsetX, cutOffsetY) / radiusScale);

  const impX = cutNormal.x * side * sepSpeed + svx * 1.15 + cutDir.x * 0.14;
  const impY = cutNormal.y * side * sepSpeed + svy * 1.15 + cutDir.y * 0.14;
  const cross = rx * impY - ry * impX;

  // Slicing off the right side (cutOffsetX > 0) tips the heavier left body CCW (< 0).
  const overhangX = Math.abs(cutOffsetX) > 2 ? cutOffsetX : (pieceCentroid.x - cutMid.x) * -1;
  const tipSign = overhangX >= 0 ? -1 : 1;
  const tipBias = leverNorm * tipSign * 0.048 * (1.28 - areaFraction * 0.52);

  // Subtle base spin so vertical center cuts still impart clean opposing crystal separation
  const centerSpin = side * (0.018 + (1 / (sizeRatio + 0.6)) * 0.024);
  const rawAng =
    (cross / Math.max(950, safeParentArea * 0.5)) * 0.13 +
    tipBias +
    (leverNorm < 0.16 ? centerSpin : centerSpin * 0.3);

  const angVel = Math.max(-0.22, Math.min(0.22, rawAng));

  return {
    vx,
    vy,
    angVel,
    side,
    areaFraction,
    swipeTransferred: swipeSpeed > 120,
  };
}
