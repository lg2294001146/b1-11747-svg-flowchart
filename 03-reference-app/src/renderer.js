// Builds one scene description used by both the live SVG and the string exporter.
// Importable from Node: DOM APIs are only touched inside SagaRenderer.

export const SVG_NS = 'http://www.w3.org/2000/svg';

export const EDGE_KINDS = Object.freeze({
  forward: { marker: 'arrow-forward', dash: null, legend: '正向主干' },
  retry: { marker: 'arrow-retry', dash: '4 4', legend: '超时重试' },
  compensation: { marker: 'arrow-compensation', dash: '7 5', legend: '逆序补偿' },
  circuit_break: { marker: 'arrow-circuit', dash: '9 4 2 4', legend: '熔断降级' }
});

export const STATUS_LABELS = Object.freeze({
  idle: '待执行',
  success: '成功',
  warning: '告警',
  retrying: '重试',
  compensated: '已补偿',
  circuit_open: '熔断',
  manual_review: '人工'
});

const el = (tag, attrs = {}, children = [], text = null) => ({ tag, attrs, children, text });

/** Shortens text that would not fit in `maxWidth` pixels at the given font size. */
function fit(text, maxWidth, size) {
  let width = 0;
  let out = '';
  for (const ch of String(text)) {
    width += ch.charCodeAt(0) > 0x2e80 ? size * 1.02 : size * 0.64;
    if (width > maxWidth) return `${out.slice(0, -1)}…`;
    out += ch;
  }
  return out;
}

export function nodeClass(id, hl) {
  const classes = ['saga-node'];
  if (hl?.plannedNodes.includes(id)) classes.push('is-planned');
  if (hl?.visitedNodes.includes(id)) classes.push('is-visited');
  if (hl?.activeNodeId === id) classes.push('is-active');
  return classes.join(' ');
}

export function edgeClass(id, hl, flowingId = null) {
  const classes = ['saga-edge'];
  if (hl?.plannedEdges.includes(id)) classes.push('is-planned');
  if (hl?.visitedEdges.includes(id)) classes.push('is-visited');
  if (hl?.activeEdgeId === id) classes.push('is-active');
  if (flowingId === id) classes.push('is-flowing');
  return classes.join(' ');
}

function buildDefs() {
  const markers = Object.entries(EDGE_KINDS).map(([kind, { marker }]) =>
    el('marker', {
      id: marker, markerWidth: 8, markerHeight: 8, refX: 7, refY: 4, orient: 'auto', markerUnits: 'userSpaceOnUse'
    }, [el('path', { d: 'M 0 0 L 7 4 L 0 8 z', class: `arrow-head kind-${kind}` })]));
  const glow = el('filter', { id: 'glow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, [
    el('feGaussianBlur', { stdDeviation: 3, result: 'blur' }),
    el('feMerge', {}, [el('feMergeNode', { in: 'blur' }), el('feMergeNode', { in: 'SourceGraphic' })])
  ]);
  return el('defs', {}, [...markers, glow]);
}

function buildLane(lane, index) {
  const cy = lane.y + lane.height / 2;
  return el('g', { 'data-lane-id': lane.id, class: `saga-lane ${index % 2 ? 'odd' : 'even'}` }, [
    el('rect', { class: 'lane-band', x: lane.x, y: lane.y, width: lane.width, height: lane.height }),
    el('line', { class: 'lane-divider', x1: lane.x, x2: lane.x + lane.width, y1: lane.y + lane.height, y2: lane.y + lane.height }),
    el('text', { class: 'lane-title', x: 10, y: cy - 4 }, [], fit(lane.label, 96, 13)),
    el('text', { class: 'lane-subtitle', x: 10, y: cy + 14 }, [], fit(lane.labelEn, 120, 10))
  ]);
}

function buildNode(node, hl) {
  const { x, y, width: w, height: h, cx, cy } = node;
  const status = hl?.nodeStatus[node.id] || 'idle';
  const diamond = node.shape === 'diamond';
  const shapes = [];
  if (diamond) {
    shapes.push(el('polygon', { 'data-role': 'node-shape', class: 'node-shape', points: `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}` }));
  } else if (node.shape === 'double-rect') {
    shapes.push(el('rect', { 'data-role': 'node-shape', class: 'node-shape', x, y, width: w, height: h, rx: 14 }));
    shapes.push(el('rect', { class: 'node-shape-inner', x: x + 4, y: y + 4, width: w - 8, height: h - 8, rx: 11 }));
  } else {
    shapes.push(el('rect', { 'data-role': 'node-shape', class: 'node-shape', x, y, width: w, height: h, rx: 10 }));
  }

  const badge = diamond ? { x: cx - 20, y: cy + 23 } : { x: x + w - 50, y: y + 8 };
  const idPos = diamond ? { x: cx, y: cy - 25, anchor: 'middle' } : { x: x + 12, y: y + 20, anchor: 'start' };
  const textWidth = diamond ? 104 : w - 16;

  return el('g', {
    'data-node-id': node.id,
    'data-node-kind': node.kind,
    'data-lane-id': node.lane,
    'data-status': status,
    class: nodeClass(node.id, hl),
    tabindex: 0,
    role: 'button',
    'aria-label': `${node.id} ${node.label} ${STATUS_LABELS[status]}`
  }, [
    ...shapes,
    el('text', { 'data-role': 'node-id', class: 'node-id', x: idPos.x, y: idPos.y, 'text-anchor': idPos.anchor }, [], fit(node.id, 40, 9.5)),
    el('g', { 'data-role': 'node-badge', class: 'node-badge' }, [
      el('rect', { x: badge.x, y: badge.y, width: 40, height: 15, rx: 7.5 }),
      el('text', { class: 'badge-text', x: badge.x + 20, y: badge.y + 11, 'text-anchor': 'middle' }, [], STATUS_LABELS[status])
    ]),
    el('text', { 'data-role': 'node-title', class: 'node-title', x: cx, y: diamond ? cy - 4 : cy + 7, 'text-anchor': 'middle' }, [], fit(node.label, textWidth, 12)),
    el('text', { 'data-role': 'node-sublabel', class: 'node-sublabel', x: cx, y: diamond ? cy + 13 : cy + 26, 'text-anchor': 'middle' }, [], fit(node.sublabel, textWidth, 10.5))
  ]);
}

function buildEdge(edge, hl) {
  const style = EDGE_KINDS[edge.kind];
  const path = { 'data-role': 'edge-path', class: 'edge-path', d: edge.path, fill: 'none', 'marker-end': `url(#${style.marker})` };
  if (style.dash) path['stroke-dasharray'] = style.dash;
  return el('g', { 'data-edge-id': edge.id, 'data-edge-kind': edge.kind, class: edgeClass(edge.id, hl) }, [
    el('path', path),
    el('text', { class: 'edge-label', x: edge.labelPos.x, y: edge.labelPos.y, 'text-anchor': edge.labelPos.anchor }, [], edge.label)
  ]);
}

function buildLegend(layout) {
  const y = layout.height - 24;
  const items = [el('text', { class: 'legend-title', x: 10, y: y + 4 }, [], '连线图例')];
  Object.entries(EDGE_KINDS).forEach(([kind, style], index) => {
    const x = 112 + index * 160;
    const line = { class: 'edge-path', d: `M ${x} ${y} L ${x + 52} ${y}`, fill: 'none', 'marker-end': `url(#${style.marker})` };
    if (style.dash) line['stroke-dasharray'] = style.dash;
    items.push(el('g', { class: 'legend-item', 'data-legend-kind': kind }, [
      el('path', line),
      el('text', { class: 'legend-text', x: x + 62, y: y + 4 }, [], style.legend)
    ]));
  });
  return el('g', { 'data-testid': 'canvas-legend', class: 'legend' }, items);
}

export function buildScene(layout, highlights = null) {
  return [
    buildDefs(),
    el('rect', { class: 'canvas-bg', x: 0, y: 0, width: layout.width, height: layout.height }),
    el('g', { class: 'layer-lanes' }, layout.lanes.map(buildLane)),
    el('g', { class: 'layer-edges' }, layout.edges.map((e) => buildEdge(e, highlights))),
    el('g', { class: 'layer-nodes' }, layout.nodes.map((n) => buildNode(n, highlights))),
    buildLegend(layout)
  ];
}

function toDom(spec, doc) {
  const node = doc.createElementNS(SVG_NS, spec.tag);
  for (const [key, value] of Object.entries(spec.attrs)) node.setAttribute(key, String(value));
  if (spec.text !== null) node.textContent = spec.text;
  for (const child of spec.children) node.appendChild(toDom(child, doc));
  return node;
}

export class SagaRenderer {
  constructor(svg) {
    this.svg = svg;
    this.nodes = new Map();
    this.edges = new Map();
    this.particle = null;
    this.layout = null;
  }

  /** Full build; only needed on first load and when a different flow is imported. */
  mount(layout) {
    const doc = this.svg.ownerDocument;
    this.layout = layout;
    this.svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    this.svg.replaceChildren(...buildScene(layout).map((spec) => toDom(spec, doc)));
    this.particle = toDom(el('circle', { 'data-testid': 'flow-particle', class: 'flow-particle', r: 6, cx: 0, cy: 0, visibility: 'hidden' }), doc);
    this.svg.appendChild(this.particle);
    this.nodes = new Map([...this.svg.querySelectorAll('g[data-node-id]')].map((g) => [g.dataset.nodeId, g]));
    this.edges = new Map([...this.svg.querySelectorAll('g[data-edge-id]')].map((g) => [g.dataset.edgeId, g]));
  }

  /** Updates classes and text in place so the SVG element count never changes. */
  applyHighlights(hl, flowingId, selectedId) {
    for (const [id, group] of this.nodes) {
      const status = hl.nodeStatus[id] || 'idle';
      group.setAttribute('class', `${nodeClass(id, hl)}${selectedId === id ? ' is-selected' : ''}`);
      group.setAttribute('data-status', status);
      group.querySelector('.badge-text').textContent = STATUS_LABELS[status];
      const title = group.querySelector('[data-role="node-title"]').textContent;
      group.setAttribute('aria-label', `${id} ${title} ${STATUS_LABELS[status]}`);
    }
    for (const [id, group] of this.edges) group.setAttribute('class', edgeClass(id, hl, flowingId));
  }

  placeParticle(edgeId, fraction) {
    const group = edgeId ? this.edges.get(edgeId) : null;
    if (!group) {
      this.hideParticle();
      return;
    }
    const path = group.querySelector('[data-role="edge-path"]');
    const point = path.getPointAtLength(Math.min(1, Math.max(0, fraction)) * path.getTotalLength());
    this.particle.setAttribute('cx', point.x.toFixed(2));
    this.particle.setAttribute('cy', point.y.toFixed(2));
    this.particle.setAttribute('class', `flow-particle kind-${group.dataset.edgeKind}`);
    this.particle.setAttribute('visibility', 'visible');
  }

  hideParticle() {
    this.particle.setAttribute('visibility', 'hidden');
  }
}
