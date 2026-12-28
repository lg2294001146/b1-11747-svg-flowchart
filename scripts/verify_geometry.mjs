#!/usr/bin/env node
/**
 * Clean-room offline geometry verifier for b1-11747-svg-flowchart.
 * Imports 03-reference-app/src/layout.js and 02-inputs/saga-flow-spec.json directly in Node.
 * Asserts VIS-01 (0 pairwise node overlap), VIS-02 (edge endpoints <= 2px from node port),
 * VIS-04 (5 swimlanes & node lane containment), and VIS-06 (orthogonal avoidance: no edge crosses non-endpoint node boxes).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const specPath = path.join(ROOT, "02-inputs", "saga-flow-spec.json");
const layoutPath = path.join(ROOT, "03-reference-app", "src", "layout.js");

const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
const layoutMod = await import(pathToFileURL(layoutPath).href);
const computeLayout = layoutMod.computeLayout || layoutMod.default;
if (typeof computeLayout !== "function") {
  console.error("layout.js must export computeLayout(spec)");
  process.exit(1);
}

const layout = computeLayout(spec);
const nodes = Array.isArray(layout.nodes) ? layout.nodes : Object.values(layout.nodes || {});
const edges = Array.isArray(layout.edges) ? layout.edges : Object.values(layout.edges || {});
const lanes = Array.isArray(layout.lanes) ? layout.lanes : Object.values(layout.lanes || {});
const nodeMap = new Map(nodes.map((n) => [n.id, n]));
const laneMap = new Map(lanes.map((l) => [l.id, l]));

const errors = [];
const checks = [];
const rec = (id, ok, detail) => {
  checks.push({ id, passed: ok, detail });
  if (!ok) errors.push(`[${id}] ${detail}`);
};

// Node bounding box helper
function nodeBox(n) {
  const x = n.x ?? (n.cx - n.width / 2);
  const y = n.y ?? (n.cy - n.height / 2);
  const w = n.width ?? n.w;
  const h = n.height ?? n.h;
  return { x, y, w, h, x2: x + w, y2: y + h };
}

// 1. Cardinality
rec("GEOM-COUNT", lanes.length === 5 && nodes.length === 14 && edges.length >= 14, `lanes=${lanes.length}, nodes=${nodes.length}, edges=${edges.length}`);

// 2. VIS-01 Pairwise zero overlap area
const overlaps = [];
for (let i = 0; i < nodes.length; i++) {
  const a = nodeBox(nodes[i]);
  for (let j = i + 1; j < nodes.length; j++) {
    const b = nodeBox(nodes[j]);
    const ox = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y, b.y));
    if (ox * oy > 0) {
      overlaps.push(`${nodes[i].id}<->${nodes[j].id} area=${(ox * oy).toFixed(1)}`);
    }
  }
}
rec("VIS-01-OFFLINE", overlaps.length === 0, overlaps.length === 0 ? "0 pairwise node overlaps among 14 nodes" : overlaps.join("; "));

// 3. VIS-04 Node containment inside assigned swimlane Y range
const laneViolations = [];
for (const n of nodes) {
  const lane = laneMap.get(n.lane);
  if (!lane) {
    laneViolations.push(`${n.id}: unknown lane ${n.lane}`);
    continue;
  }
  const b = nodeBox(n);
  const ly1 = lane.y;
  const ly2 = lane.y + lane.height;
  if (b.y < ly1 - 0.5 || b.y2 > ly2 + 0.5) {
    laneViolations.push(`${n.id} [${b.y.toFixed(1)},${b.y2.toFixed(1)}] outside lane ${lane.id} [${ly1},${ly2}]`);
  }
}
rec("VIS-04-OFFLINE", laneViolations.length === 0, laneViolations.length === 0 ? "All 14 nodes strictly inside their swimlanes" : laneViolations.join("; "));

// Parse SVG path points (M, L, H, V, Q) into polyline vertices
function extractVertices(d) {
  const pts = [];
  const tokens = String(d || "").match(/[MLHVQZmlhvqz]|-?\d+(?:\.\d+)?/g) || [];
  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    }
    if (cmd === "M" || cmd === "L") {
      cx = parseFloat(tokens[i++]);
      cy = parseFloat(tokens[i++]);
      pts.push({ x: cx, y: cy });
      if (cmd === "M") cmd = "L";
    } else if (cmd === "H") {
      cx = parseFloat(tokens[i++]);
      pts.push({ x: cx, y: cy });
    } else if (cmd === "V") {
      cy = parseFloat(tokens[i++]);
      pts.push({ x: cx, y: cy });
    } else if (cmd === "Q") {
      // Skip control point, take curve end point (approximates corner safely)
      const qx = parseFloat(tokens[i++]);
      const qy = parseFloat(tokens[i++]);
      cx = parseFloat(tokens[i++]);
      cy = parseFloat(tokens[i++]);
      pts.push({ x: (qx + cx) / 2, y: (qy + cy) / 2 });
      pts.push({ x: cx, y: cy });
    } else if (cmd === "Z" || cmd === "z") {
      break;
    } else {
      i++;
    }
  }
  return pts;
}

// Minimum distance from point to boundary of node shape (rect or diamond)
function distToNodeBoundary(pt, n) {
  const b = nodeBox(n);
  if (n.kind === "gateway") {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const verts = [
      { x: cx, y: b.y },
      { x: b.x2, y: cy },
      { x: cx, y: b.y2 },
      { x: b.x, y: cy },
    ];
    let best = Infinity;
    for (let k = 0; k < 4; k++) {
      const p1 = verts[k];
      const p2 = verts[(k + 1) % 4];
      best = Math.min(best, pointSegDist(pt, p1, p2));
    }
    return best;
  }
  const dx = Math.max(b.x - pt.x, 0, pt.x - b.x2);
  const dy = Math.max(b.y - pt.y, 0, pt.y - b.y2);
  if (dx > 0 || dy > 0) return Math.hypot(dx, dy);
  return Math.min(pt.x - b.x, b.x2 - pt.x, pt.y - b.y, b.y2 - pt.y);
}

function pointSegDist(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const l2 = vx * vx + vy * vy;
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

// Segment vs axis-aligned box interior intersection (shrunk by 1px to ignore exact boundary touch)
function segIntersectsBox(p1, p2, box) {
  const minX = box.x + 1;
  const maxX = box.x2 - 1;
  const minY = box.y + 1;
  const maxY = box.y2 - 1;
  if (minX >= maxX || minY >= maxY) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const clips = [
    [-dx, p1.x - minX],
    [dx, maxX - p1.x],
    [-dy, p1.y - minY],
    [dy, maxY - p1.y],
  ];
  for (const [p, q] of clips) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

// 4. VIS-02 Arrow endpoint distance <= 2px + VIS-06 Orthogonal avoidance (no crossing non-endpoint boxes)
const portMisses = [];
const boxCrossings = [];
for (const e of edges) {
  const pts = Array.isArray(e.points) && e.points.length >= 2 ? e.points : extractVertices(e.path || e.d);
  if (pts.length < 2) {
    portMisses.push(`${e.id}: insufficient points`);
    continue;
  }
  const src = nodeMap.get(e.from);
  const dst = nodeMap.get(e.to);
  if (!src || !dst) {
    portMisses.push(`${e.id}: missing endpoint`);
    continue;
  }
  const dStart = distToNodeBoundary(pts[0], src);
  const dEnd = distToNodeBoundary(pts[pts.length - 1], dst);
  if (dStart > 2.0 || dEnd > 2.0) {
    portMisses.push(`${e.id} (${e.from}->${e.to}): dStart=${dStart.toFixed(2)}px, dEnd=${dEnd.toFixed(2)}px`);
  }
  for (let s = 0; s < pts.length - 1; s++) {
    for (const n of nodes) {
      if (n.id === e.from || n.id === e.to) continue;
      if (segIntersectsBox(pts[s], pts[s + 1], nodeBox(n))) {
        boxCrossings.push(`${e.id} (${e.from}->${e.to}) crosses ${n.id}`);
        break;
      }
    }
  }
}

rec("VIS-02-OFFLINE", portMisses.length === 0, portMisses.length === 0 ? `All ${edges.length} edge endpoints within <= 2px of node ports` : portMisses.join("; "));
rec("VIS-06-OFFLINE", boxCrossings.length === 0, boxCrossings.length === 0 ? `All ${edges.length} edges avoid non-endpoint node boxes` : boxCrossings.join("; "));

const report = {
  script: "verify_geometry.mjs",
  passed: errors.length === 0,
  canvas: { width: layout.width, height: layout.height },
  counts: { lanes: lanes.length, nodes: nodes.length, edges: edges.length },
  checks,
  errors,
};
console.log(JSON.stringify(report, null, 2));
process.exit(errors.length === 0 ? 0 : 1);
