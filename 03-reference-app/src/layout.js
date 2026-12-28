// Pure geometry: no DOM access, importable from Node.

export const METRICS = Object.freeze({
  laneLabelWidth: 112,
  columnWidth: 200,
  laneHeight: 140,
  topMargin: 8,
  rightMargin: 16,
  legendHeight: 48,
  rectWidth: 160,
  rectHeight: 80,
  diamondWidth: 164,
  diamondHeight: 104,
  cornerRadius: 8
});

const PORT_DIRECTION = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
const STUB = 14;
const CLEARANCE = 4;
const TURN_PENALTY = 40;

function defaultPorts(from, to) {
  if (from.cy === to.cy) return from.cx < to.cx ? ['right', 'left'] : ['bottom', 'bottom'];
  return [from.cy < to.cy ? 'bottom' : 'top', from.cx < to.cx ? 'left' : from.cx > to.cx ? 'right' : from.cy < to.cy ? 'top' : 'bottom'];
}

function portsOf(box) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return {
    left: { x: box.x, y: cy },
    right: { x: box.x + box.width, y: cy },
    top: { x: cx, y: box.y },
    bottom: { x: cx, y: box.y + box.height }
  };
}

/** True when an axis-aligned segment passes through the rectangle grown by `pad`. */
export function segmentIntersectsRect(a, b, rect, pad = 0) {
  const left = rect.x - pad;
  const right = rect.x + rect.width + pad;
  const top = rect.y - pad;
  const bottom = rect.y + rect.height + pad;
  return Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom;
}

function simplify(points) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    const prev = out[out.length - 2];
    if (prev && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) out.pop();
    out.push({ x: p.x, y: p.y });
  }
  return out;
}

function isValidRoute(points, nodes, fromId, toId, fromPort, toPort) {
  if (points.length < 2) return false;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a.x !== b.x && a.y !== b.y) return false;
    for (const node of nodes) {
      const isEndpoint = node.id === fromId || node.id === toId;
      if (segmentIntersectsRect(a, b, node, isEndpoint ? -0.5 : CLEARANCE)) return false;
    }
  }
  const leaves = PORT_DIRECTION[fromPort];
  const enters = PORT_DIRECTION[toPort];
  const [first, second] = points;
  const last = points[points.length - 1];
  const before = points[points.length - 2];
  return Math.sign(second.x - first.x) === leaves[0] && Math.sign(second.y - first.y) === leaves[1]
    && Math.sign(last.x - before.x) === -enters[0] && Math.sign(last.y - before.y) === -enters[1];
}

/** Route built from the edge's declared ports and optional gutter channel hint. */
function hintedRoute(edge, start, end, fromPort, toPort, lanes) {
  const hint = edge.channel || {};
  const offset = Number(edge.channelOffset) || 0;
  let channelY = null;
  let channelX = null;
  const lane = hint.lane ? lanes.find((item) => item.id === hint.lane) : null;
  if (lane) channelY = (hint.side === 'top' ? lane.y : lane.y + lane.height) + offset;
  if (Number.isInteger(hint.column)) {
    const side = hint.columnSide || (lane ? 'right' : hint.side);
    const boundary = side === 'left' ? hint.column : hint.column + 1;
    channelX = METRICS.laneLabelWidth + boundary * METRICS.columnWidth + (lane ? 0 : offset);
  }

  let middle = [];
  if (channelY !== null && channelX !== null) {
    middle = [{ x: start.x, y: channelY }, { x: channelX, y: channelY }, { x: channelX, y: end.y }];
  } else if (channelY !== null) {
    middle = [{ x: start.x, y: channelY }, { x: end.x, y: channelY }];
  } else if (channelX !== null) {
    middle = [{ x: channelX, y: start.y }, { x: channelX, y: end.y }];
  } else {
    const startHorizontal = fromPort === 'left' || fromPort === 'right';
    const endHorizontal = toPort === 'left' || toPort === 'right';
    if (startHorizontal && !endHorizontal) middle = [{ x: end.x, y: start.y }];
    else if (!startHorizontal && endHorizontal) middle = [{ x: start.x, y: end.y }];
    else if (startHorizontal && start.y !== end.y) {
      const x = (start.x + end.x) / 2;
      middle = [{ x, y: start.y }, { x, y: end.y }];
    } else if (!startHorizontal && start.x !== end.x) {
      const y = (start.y + end.y) / 2;
      middle = [{ x: start.x, y }, { x: end.x, y }];
    }
  }
  return simplify([start, ...middle, end]);
}

class MinHeap {
  constructor() { this.items = []; }
  push(item) {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent].cost <= items[i].cost) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        let small = i;
        const l = 2 * i + 1;
        const r = l + 1;
        if (l < items.length && items[l].cost < items[small].cost) small = l;
        if (r < items.length && items[r].cost < items[small].cost) small = r;
        if (small === i) break;
        [items[small], items[i]] = [items[i], items[small]];
        i = small;
      }
    }
    return top;
  }
}

/** Shortest orthogonal path on the gutter grid, used when the hinted route collides. */
function searchRoute(start, end, fromPort, toPort, nodes, lanes, columns, width) {
  const stubOf = (p, port) => ({ x: p.x + PORT_DIRECTION[port][0] * STUB, y: p.y + PORT_DIRECTION[port][1] * STUB });
  const s = stubOf(start, fromPort);
  const t = stubOf(end, toPort);
  const xSet = new Set([s.x, t.x, width - 4]);
  const ySet = new Set([s.y, t.y]);
  for (let c = 0; c <= columns; c += 1) xSet.add(METRICS.laneLabelWidth + c * METRICS.columnWidth);
  for (const lane of lanes) { ySet.add(lane.y + 4); ySet.add(lane.y + lane.height - 4); }
  for (const node of nodes) { xSet.add(node.cx); ySet.add(node.cy); }
  const xs = [...xSet].sort((a, b) => a - b);
  const ys = [...ySet].sort((a, b) => a - b);
  const blocked = (a, b) => nodes.some((node) => segmentIntersectsRect(a, b, node, CLEARANCE + 2));

  const startKey = `${xs.indexOf(s.x)},${ys.indexOf(s.y)}`;
  const heap = new MinHeap();
  const best = new Map();
  heap.push({ cost: 0, i: xs.indexOf(s.x), j: ys.indexOf(s.y), dir: PORT_DIRECTION[fromPort].join(), path: [startKey] });
  while (heap.items.length) {
    const state = heap.pop();
    const here = { x: xs[state.i], y: ys[state.j] };
    if (here.x === t.x && here.y === t.y) {
      const inner = state.path.map((key) => {
        const [i, j] = key.split(',').map(Number);
        return { x: xs[i], y: ys[j] };
      });
      return simplify([start, ...inner, end]);
    }
    for (const [di, dj] of Object.values(PORT_DIRECTION)) {
      const i = state.i + di;
      const j = state.j + dj;
      if (i < 0 || j < 0 || i >= xs.length || j >= ys.length) continue;
      const next = { x: xs[i], y: ys[j] };
      if (blocked(here, next)) continue;
      const dir = `${di},${dj}`;
      const cost = state.cost + Math.abs(next.x - here.x) + Math.abs(next.y - here.y) + (dir === state.dir ? 0 : TURN_PENALTY);
      const key = `${i},${j},${dir}`;
      if (best.has(key) && best.get(key) <= cost) continue;
      best.set(key, cost);
      heap.push({ cost, i, j, dir, path: [...state.path, `${i},${j}`] });
    }
  }
  return null;
}

export function roundedPath(points, radius = METRICS.cornerRadius) {
  if (!points.length) return '';
  const fmt = (n) => Math.round(n * 100) / 100;
  let d = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const corner = points[i];
    const next = points[i + 1];
    const inLength = Math.abs(corner.x - prev.x) + Math.abs(corner.y - prev.y);
    const outLength = Math.abs(next.x - corner.x) + Math.abs(next.y - corner.y);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    const ax = corner.x - Math.sign(corner.x - prev.x) * r;
    const ay = corner.y - Math.sign(corner.y - prev.y) * r;
    const bx = corner.x + Math.sign(next.x - corner.x) * r;
    const by = corner.y + Math.sign(next.y - corner.y) * r;
    d += ` L ${fmt(ax)} ${fmt(ay)} Q ${fmt(corner.x)} ${fmt(corner.y)} ${fmt(bx)} ${fmt(by)}`;
  }
  const end = points[points.length - 1];
  return `${d} L ${fmt(end.x)} ${fmt(end.y)}`;
}

function textWidth(text, size) {
  let width = 0;
  for (const ch of text) width += ch.charCodeAt(0) > 0x2e80 ? size : size * 0.6;
  return width;
}

const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** Picks a label position on the edge that stays clear of nodes and earlier labels. */
function placeLabel(label, points, nodes, taken) {
  const segments = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    segments.push({ a, b, length: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) });
  }
  segments.sort((p, q) => q.length - p.length);
  const width = textWidth(label, 10.5) + 2;
  let fallback = null;
  for (const { a, b } of segments) {
    for (const fraction of [0.5, 0.3, 0.7]) {
      const x = a.x + (b.x - a.x) * fraction;
      const y = a.y + (b.y - a.y) * fraction;
      const candidates = a.y === b.y
        ? [{ x, y: y - 5, anchor: 'middle' }, { x, y: y + 14, anchor: 'middle' }]
        : [{ x: x + 6, y: y + 4, anchor: 'start' }, { x: x - 6, y: y + 4, anchor: 'end' }];
      for (const c of candidates) {
        const left = c.anchor === 'middle' ? c.x - width / 2 : c.anchor === 'end' ? c.x - width : c.x;
        const box = { x: left, y: c.y - 11, width, height: 14 };
        fallback ||= { ...c, box };
        if (nodes.some((n) => overlaps(box, n)) || taken.some((t) => overlaps(box, t))) continue;
        return { ...c, box };
      }
    }
  }
  return fallback;
}

export function computeLayout(spec) {
  const M = METRICS;
  const sortedLanes = [...spec.lanes].sort((a, b) => a.order - b.order);
  const columns = Math.max(0, ...spec.nodes.map((n) => n.col)) + 1;
  const width = M.laneLabelWidth + columns * M.columnWidth + M.rightMargin;
  const height = M.topMargin + sortedLanes.length * M.laneHeight + M.legendHeight;

  const lanes = sortedLanes.map((lane, index) => ({
    id: lane.id,
    label: lane.label,
    labelEn: lane.labelEn || '',
    order: lane.order,
    x: 0,
    y: M.topMargin + index * M.laneHeight,
    width,
    height: M.laneHeight
  }));

  const nodes = spec.nodes.map((node) => {
    const lane = lanes.find((item) => item.id === node.lane);
    const diamond = node.kind === 'gateway';
    const w = diamond ? M.diamondWidth : M.rectWidth;
    const h = diamond ? M.diamondHeight : M.rectHeight;
    const cx = M.laneLabelWidth + node.col * M.columnWidth + M.columnWidth / 2;
    const cy = lane.y + lane.height / 2;
    const box = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
    return {
      id: node.id,
      lane: node.lane,
      col: node.col,
      kind: node.kind,
      label: node.label,
      sublabel: node.sublabel || '',
      shape: diamond ? 'diamond' : node.kind === 'terminal' ? 'double-rect' : 'rect',
      ...box,
      cx,
      cy,
      bbox: box,
      ports: portsOf(box)
    };
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const takenLabels = [];
  const edges = spec.edges.map((edge) => {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    const [autoFrom, autoTo] = defaultPorts(from, to);
    const fromPort = edge.fromPort || autoFrom;
    const toPort = edge.toPort || autoTo;
    const start = from.ports[fromPort];
    const end = to.ports[toPort];
    let points = hintedRoute(edge, start, end, fromPort, toPort, lanes);
    let collisionFree = isValidRoute(points, nodes, from.id, to.id, fromPort, toPort);
    if (!collisionFree) {
      const found = searchRoute(start, end, fromPort, toPort, nodes, lanes, columns, width);
      if (found) {
        points = found;
        collisionFree = true;
      }
    }
    const label = edge.label || '';
    const labelPos = placeLabel(label, points, nodes, takenLabels);
    if (label) takenLabels.push(labelPos.box);
    const path = roundedPath(points);
    return {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      label,
      fromPort,
      toPort,
      points,
      start: { ...start },
      end: { ...end },
      path,
      d: path,
      labelPos: { x: labelPos.x, y: labelPos.y, anchor: labelPos.anchor },
      collisionFree
    };
  });

  return { width, height, lanes, nodes, edges };
}
