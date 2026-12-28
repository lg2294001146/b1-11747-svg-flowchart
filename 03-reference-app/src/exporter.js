import { buildScene, SVG_NS } from './renderer.js';
import { computeHighlights } from './engine.js';

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n';
const FONT = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

export const tokenToCssName = (key) => `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/**
 * SVG stylesheet shared by the page and the exported file. `c(token)` returns either a CSS
 * variable reference (page) or a literal colour (export).
 */
export function buildSvgStyle(c) {
  const kinds = { forward: 'edgeForward', retry: 'edgeRetry', compensation: 'edgeCompensation', circuit_break: 'edgeCircuitBreak' };
  const statuses = {
    success: 'statusSuccess', warning: 'statusWarning', retrying: 'statusWarning',
    compensated: 'statusInfo', circuit_open: 'statusError', manual_review: 'statusError'
  };
  const rules = [
    `.saga-canvas text { font-family: ${FONT}; }`,
    `.canvas-bg { fill: ${c('background')}; }`,
    `.saga-lane.even .lane-band { fill: ${c('laneBgEven')}; }`,
    `.saga-lane.odd .lane-band { fill: ${c('laneBgOdd')}; }`,
    `.lane-divider { stroke: ${c('border')}; stroke-width: 1; }`,
    `.lane-title { fill: ${c('textPrimary')}; font-size: 13px; font-weight: 700; }`,
    `.lane-subtitle { fill: ${c('textSecondary')}; font-size: 10px; }`,
    `.node-shape { fill: ${c('surfaceElevated')}; stroke: ${c('border')}; stroke-width: 1.5; }`,
    `.node-shape-inner { fill: none; stroke: ${c('border')}; stroke-width: 1; }`,
    '.saga-node { cursor: pointer; outline: none; }',
    `.saga-node[data-node-kind="compensation"] .node-shape { stroke: ${c('edgeCompensation')}; }`,
    `.saga-node.is-planned .node-shape { stroke-width: 2; }`,
    `.node-title { fill: ${c('textPrimary')}; font-size: 12px; font-weight: 700; }`,
    `.node-sublabel { fill: ${c('textSecondary')}; font-size: 10.5px; }`,
    `.node-id { fill: ${c('textSecondary')}; font-size: 9.5px; font-weight: 600; }`,
    `.node-badge rect { fill: ${c('surface')}; stroke: ${c('border')}; stroke-width: 1; }`,
    `.badge-text { fill: ${c('textPrimary')}; font-size: 9.5px; }`,
    '.edge-path { fill: none; stroke-width: 1.8; }',
    '.saga-edge .edge-path { opacity: 0.55; }',
    '.saga-edge.is-planned .edge-path { opacity: 0.8; }',
    '.saga-edge.is-visited .edge-path, .saga-edge.is-flowing .edge-path { opacity: 1; }',
    '.saga-edge.is-visited .edge-path { stroke-width: 2.6; }',
    '.saga-edge.is-active .edge-path, .saga-edge.is-flowing .edge-path { stroke-width: 3.4; }',
    `.edge-label { fill: ${c('textPrimary')}; font-size: 10.5px; paint-order: stroke; stroke: ${c('background')}; stroke-width: 3px; stroke-linejoin: round; }`,
    `.legend-title, .legend-text { fill: ${c('textPrimary')}; font-size: 11px; }`,
    `.flow-particle { stroke: ${c('textPrimary')}; stroke-width: 1.5; pointer-events: none; filter: url(#glow); }`
  ];
  for (const [kind, token] of Object.entries(kinds)) {
    rules.push(`[data-edge-kind="${kind}"] .edge-path, [data-legend-kind="${kind}"] .edge-path { stroke: ${c(token)}; }`);
    rules.push(`.arrow-head.kind-${kind}, .flow-particle.kind-${kind} { fill: ${c(token)}; }`);
  }
  for (const [status, token] of Object.entries(statuses)) {
    const scope = `.saga-node[data-node-kind][data-status="${status}"]`;
    rules.push(`${scope} .node-shape { stroke: ${c(token)}; stroke-width: 2.4; }`);
    rules.push(`${scope} .node-badge rect { stroke: ${c(token)}; stroke-width: 1.8; }`);
  }
  rules.push(
    `.saga-node.is-active .node-shape { stroke-width: 4; filter: url(#glow); }`,
    `.saga-node.is-selected .node-shape, .saga-node:focus-visible .node-shape { stroke: ${c('textPrimary')}; stroke-width: 3; }`
  );
  return rules.join('\n');
}

/** Accepts either the whole design-tokens file or a single theme object. */
function themeColors(themeTokens, theme) {
  if (themeTokens?.background) return themeTokens;
  const colors = themeTokens?.[theme || themeTokens?.defaultTheme || 'dark'];
  if (!colors?.background) throw new Error('Theme tokens are missing');
  return colors;
}

const literalStyle = (colors) => buildSvgStyle((token) => String(colors[token] || '#888888').replace(/[^#\w(),.% -]/g, ''));

const escapeXml = (value) => String(value)
  // eslint-disable-next-line no-control-regex
  .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function serialize(spec) {
  const attrs = Object.entries(spec.attrs).map(([k, v]) => ` ${k}="${escapeXml(v)}"`).join('');
  const inner = (spec.text !== null ? escapeXml(spec.text) : '') + spec.children.map(serialize).join('');
  return inner ? `<${spec.tag}${attrs}>${inner}</${spec.tag}>` : `<${spec.tag}${attrs}/>`;
}

export function buildStandaloneSvgFromLayout(layout, themeTokens, state = {}) {
  const colors = themeColors(themeTokens, state.theme);
  const highlights = state.steps ? computeHighlights(state.steps, state.currentStep ?? state.steps.length) : null;
  const body = buildScene(layout, highlights).map(serialize).join('\n');
  return `${XML_HEADER}<svg xmlns="${SVG_NS}" class="saga-canvas" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}">\n<style>\n${escapeXml(literalStyle(colors))}\n</style>\n${body}\n</svg>\n`;
}

/** Exports the live SVG, keeping its current highlight classes. */
export function buildStandaloneSvg(svgElement, themeTokens) {
  const doc = svgElement.ownerDocument;
  const theme = doc.documentElement.dataset.theme;
  const clone = svgElement.cloneNode(true);
  for (const attr of ['style', 'id', 'data-testid']) clone.removeAttribute(attr);
  clone.querySelector('.flow-particle')?.remove();
  clone.querySelectorAll('[tabindex]').forEach((n) => n.removeAttribute('tabindex'));
  const [, , width, height] = clone.getAttribute('viewBox').split(/\s+/);
  clone.setAttribute('width', width);
  clone.setAttribute('height', height);
  const style = doc.createElementNS(SVG_NS, 'style');
  style.textContent = literalStyle(themeColors(themeTokens, theme));
  clone.insertBefore(style, clone.firstChild);
  return `${XML_HEADER}${new XMLSerializer().serializeToString(clone)}\n`;
}

export function buildTrajectorySnapshot(state) {
  const steps = state.steps.map((step) => ({ ...step }));
  const currentStep = state.currentStep ?? 0;
  const highlights = computeHighlights(steps, currentStep);
  return {
    scenarioId: state.scenarioId,
    params: { ...state.params },
    currentStep,
    totalSteps: steps.length,
    totalLatencyMs: steps.reduce((sum, step) => sum + step.latencyMs, 0),
    terminalStatus: state.terminalStatus,
    visitedNodes: highlights.visitedNodes,
    visitedEdges: highlights.visitedEdges,
    steps
  };
}

export function downloadFile(filename, content, type, doc = document) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = doc.createElement('a');
  link.href = url;
  link.download = filename;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
