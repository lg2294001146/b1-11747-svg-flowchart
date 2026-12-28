// Wires the DOM to the layout, renderer, engine and exporter.
import { computeLayout } from './layout.js';
import { SagaRenderer, STATUS_LABELS, EDGE_KINDS } from './renderer.js';
import { buildTrajectory, computeHighlights, countStatuses, normalizeParams, sumLatency, SagaPlayer } from './engine.js';
import { loadInputs, parseImport, scenariosMatchSpec, supportsBuiltinModel, walkScenario, MAX_IMPORT_CHARS } from './dataLoader.js';
import { buildStandaloneSvg, buildSvgStyle, buildTrajectorySnapshot, downloadFile, tokenToCssName } from './exporter.js';

const $ = (testId) => document.querySelector(`[data-testid="${testId}"]`);
const root = document.documentElement;
const KIND_LABELS = { start: '开始节点', service: '服务动作', gateway: '条件网关', compensation: '补偿动作', terminal: '终态节点' };

const app = {
  builtin: null,
  spec: null,
  scenarios: [],
  tokens: null,
  scenarioId: null,
  params: null,
  trajectory: null,
  selectedNodeId: null
};
let renderer;
let player;

/* ---------- theme ---------- */

function applyTheme(theme) {
  root.dataset.theme = theme;
  for (const [key, value] of Object.entries(app.tokens[theme])) root.style.setProperty(tokenToCssName(key), value);
  const button = $('btn-theme-toggle');
  button.textContent = theme === 'dark' ? '切换浅色' : '切换深色';
  button.setAttribute('aria-pressed', String(theme === 'light'));
}

/* ---------- state to view ---------- */

const cumulativeAt = (step) => sumLatency(app.trajectory.steps.slice(0, step));

function flowingEdgeId() {
  const next = app.trajectory.steps[player.currentStep];
  return next && (player.playing || player.progress > 0) && !player.reducedMotion ? next.edgeId : null;
}

function updateParticle() {
  if (player.reducedMotion) {
    renderer.hideParticle();
    return;
  }
  const flowing = flowingEdgeId();
  if (flowing) renderer.placeParticle(flowing, player.progress);
  else renderer.placeParticle(app.trajectory.steps[player.currentStep - 1]?.edgeId, 1);
}

function slaBreaches(steps) {
  const sla = new Map(app.spec.nodes.map((n) => [n.id, n.slaMs]));
  return steps.filter((s) => Number.isFinite(sla.get(s.nodeId)) && s.latencyMs > sla.get(s.nodeId));
}

function render() {
  const { steps, terminalStatus, totalLatencyMs } = app.trajectory;
  const current = player.currentStep;
  const total = steps.length;
  const highlights = computeHighlights(steps, current);
  renderer.applyHighlights(highlights, flowingEdgeId(), app.selectedNodeId);
  updateParticle();

  const counts = countStatuses(steps.slice(0, current));
  const percent = total ? Math.round((current / total) * 100) : 0;
  $('progress-pct').textContent = `${percent}%`;
  $('progress-step').textContent = `步骤 ${current} / ${total}`;
  const slider = $('progress-slider');
  slider.max = String(total);
  slider.value = String(current);
  slider.setAttribute('aria-valuetext', `第 ${current} 步，共 ${total} 步`);
  $('stat-latency').textContent = `${cumulativeAt(current)} ms`;
  $('stat-total-latency').textContent = `全程 ${totalLatencyMs} ms`;
  $('stat-success').textContent = String(counts.success);
  $('stat-compensated').textContent = String(counts.compensated);
  $('stat-retried').textContent = String(counts.retried);
  $('stat-circuit').textContent = String(counts.circuitBroken);
  const reached = total > 0 && current === total;
  $('stat-terminal').textContent = terminalStatus;
  $('stat-terminal').dataset.reached = String(reached);
  $('terminal-caption').textContent = reached ? '终态（已达成）' : '终态（推演）';

  const breaches = slaBreaches(steps);
  const alert = $('sla-alert');
  alert.dataset.active = String(breaches.length > 0);
  alert.textContent = breaches.length
    ? `SLA 告警：${[...new Set(breaches.map((s) => s.nodeId))].join('、')} 超出节点时限`
    : 'SLA 正常：当前轨迹无超时节点';

  const play = $('btn-play-pause');
  play.textContent = player.playing ? '暂停' : '播放';
  play.setAttribute('aria-pressed', String(player.playing));
  $('btn-step-prev').disabled = current === 0;
  $('btn-step-next').disabled = current === total;

  const log = $('event-log');
  for (const [index, row] of [...log.children].entries()) {
    const active = index === current - 1;
    row.classList.toggle('is-active', active);
    row.classList.toggle('is-pending', index >= current);
    if (active) row.setAttribute('aria-current', 'step');
    else row.removeAttribute('aria-current');
  }
  const activeRow = log.children[current - 1];
  const offset = activeRow ? activeRow.offsetTop - log.clientHeight / 2 + activeRow.offsetHeight / 2 : 0;
  log.scrollTop = Math.max(0, offset);

  renderDrawer(highlights);
}

function renderLog() {
  const breaches = new Set(slaBreaches(app.trajectory.steps));
  let cumulative = 0;
  const rows = app.trajectory.steps.map((step, index) => {
    cumulative += step.latencyMs;
    const row = document.createElement('li');
    row.dataset.testid = `log-row-${index}`;
    row.dataset.status = step.status;
    const add = (className, text) => {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = text;
      row.appendChild(span);
    };
    add('log-time', `T+${(cumulative / 1000).toFixed(3)}s`);
    add('log-service', String(step.service ?? ''));
    add('log-status', STATUS_LABELS[step.status]);
    add('log-action', `${step.nodeId} · ${step.action ?? ''}`);
    add('log-latency', `+${step.latencyMs} ms / 累计 ${cumulative} ms${breaches.has(step) ? ' · 超 SLA' : ''}`);
    add('log-detail', String(step.detail ?? ''));
    return row;
  });
  $('event-log').replaceChildren(...rows);
}

function renderDrawer(highlights) {
  const node = app.spec.nodes.find((n) => n.id === app.selectedNodeId);
  const body = document.getElementById('drawer-body');
  if (!node) {
    body.textContent = '点击画布中的任意节点查看详情。';
    return;
  }
  const lane = app.spec.lanes.find((l) => l.id === node.lane);
  const status = highlights.nodeStatus[node.id] || 'idle';
  const fields = [
    ['节点 ID', node.id],
    ['标题', `${node.label} / ${node.sublabel || ''}`],
    ['所属泳道', `${lane.label} (${lane.labelEn || lane.id})`],
    ['类型', `${KIND_LABELS[node.kind]} (${node.kind})`],
    ['SLA 阈值', Number.isFinite(node.slaMs) ? `${node.slaMs} ms` : '未设置'],
    ['补偿动作', node.compensationAction || '无'],
    ['当前状态', `${STATUS_LABELS[status]} (${status})`],
    ['说明', node.description || '—']
  ];
  const list = document.createElement('dl');
  for (const [term, value] of fields) {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = String(value);
    list.append(dt, dd);
  }
  body.replaceChildren(list);
}

/* ---------- trajectory changes ---------- */

function recompute({ reset = false } = {}) {
  app.trajectory = buildTrajectory(app.spec, app.scenarios, app.scenarioId, app.params);
  app.params = app.trajectory.params;
  player.setTotal(app.trajectory.totalSteps, { reset });
  renderLog();
  render();
}

function syncParamControls() {
  const fields = { 'param-latency': 'paymentLatencyMs', 'param-timeout': 'timeoutThresholdMs', 'param-retries': 'maxRetries' };
  for (const [testId, key] of Object.entries(fields)) {
    $(testId).value = String(app.params[key]);
    $(`${testId}-value`).textContent = key === 'maxRetries' ? `${app.params[key]} 次` : `${app.params[key]} ms`;
  }
}

function setScenario(id) {
  const scenario = app.scenarios.find((s) => s.id === id);
  if (!scenario) return false;
  app.scenarioId = id;
  app.params = normalizeParams(scenario.defaultParams, normalizeParams(app.spec.defaultParams));
  for (const button of document.querySelectorAll('[data-scenario]')) {
    button.setAttribute('aria-pressed', String(button.dataset.scenario === id));
  }
  $('scenario-description').textContent = scenario.description || scenario.name || id;
  syncParamControls();
  recompute({ reset: true });
  return true;
}

function onParamInput() {
  app.params = normalizeParams({
    paymentLatencyMs: $('param-latency').value,
    timeoutThresholdMs: $('param-timeout').value,
    maxRetries: $('param-retries').value
  }, app.params);
  syncParamControls();
  recompute();
}

/* ---------- flow loading ---------- */

function mountFlow(spec, scenarios, custom) {
  const layout = computeLayout(spec);
  app.spec = spec;
  app.scenarios = scenarios;
  app.selectedNodeId = null;
  renderer.mount(layout);
  for (const button of document.querySelectorAll('[data-scenario]')) {
    button.disabled = !scenarios.some((s) => s.id === button.dataset.scenario);
  }
  const hasModel = supportsBuiltinModel(spec, app.builtin.spec);
  for (const testId of ['param-latency', 'param-timeout', 'param-retries']) $(testId).disabled = !hasModel;
  $('custom-banner').hidden = !custom;
  setScenario(scenarios[0].id);
}

function importFlow(text) {
  const errorBox = $('import-error');
  const previous = { spec: app.spec, scenarios: app.scenarios, custom: !$('custom-banner').hidden };
  try {
    const { spec, scenarios } = parseImport(text);
    let next = scenarios;
    if (!next) {
      const builtinFits = supportsBuiltinModel(spec, app.builtin.spec) && scenariosMatchSpec(spec, app.builtin.scenarios);
      next = builtinFits ? app.builtin.scenarios : [walkScenario(spec)];
    }
    mountFlow(spec, next, true);
    errorBox.hidden = true;
    errorBox.textContent = '';
    $('import-success').textContent = `已载入：${spec.nodes.length} 个节点，${spec.edges.length} 条连线`;
    return true;
  } catch (error) {
    if (app.spec !== previous.spec) mountFlow(previous.spec, previous.scenarios, previous.custom);
    $('import-success').textContent = '';
    errorBox.textContent = `导入失败，已保留原流程图。${error.message}`;
    errorBox.hidden = false;
    return false;
  }
}

/* ---------- export ---------- */

const exportSvg = () => buildStandaloneSvg(document.getElementById('saga-canvas'), app.tokens);
const exportJson = () => buildTrajectorySnapshot({ ...app.trajectory, currentStep: player.currentStep });

function getState() {
  const highlights = computeHighlights(app.trajectory.steps, player.currentStep);
  return structuredClone({
    ...exportJson(),
    cumulativeLatencyMs: cumulativeAt(player.currentStep),
    counts: countStatuses(app.trajectory.steps.slice(0, player.currentStep)),
    activeNodeId: highlights.activeNodeId,
    activeEdgeId: highlights.activeEdgeId,
    playing: player.playing,
    speed: player.speed,
    theme: root.dataset.theme,
    reducedMotion: player.reducedMotion
  });
}

/* ---------- wiring ---------- */

const stepNext = () => player.seek(player.currentStep + 1);
const stepPrev = () => player.seek(player.currentStep - 1);
const reset = () => player.seek(0);

function bindEvents() {
  $('btn-play-pause').addEventListener('click', () => player.toggle());
  $('btn-step-next').addEventListener('click', stepNext);
  $('btn-step-prev').addEventListener('click', stepPrev);
  $('btn-reset').addEventListener('click', reset);
  $('speed-select').addEventListener('change', (e) => { player.speed = Number(e.target.value) || 1; });
  $('progress-slider').addEventListener('input', (e) => player.seek(Number(e.target.value)));
  for (const testId of ['param-latency', 'param-timeout', 'param-retries']) $(testId).addEventListener('input', onParamInput);
  for (const button of document.querySelectorAll('[data-scenario]')) {
    button.addEventListener('click', () => setScenario(button.dataset.scenario));
  }
  $('btn-theme-toggle').addEventListener('click', () => applyTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));

  const svg = document.getElementById('saga-canvas');
  const select = (event) => {
    const group = event.target.closest('g[data-node-id]');
    if (!group) return false;
    app.selectedNodeId = group.dataset.nodeId;
    render();
    return true;
  };
  svg.addEventListener('click', select);
  svg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && select(e)) e.preventDefault(); });

  let zoom = 1;
  const setZoom = (value) => {
    zoom = Math.min(4, Math.max(1, value));
    svg.style.width = `${zoom * 100}%`;
    $('zoom-level').textContent = `${Math.round(zoom * 100)}%`;
  };
  $('btn-zoom-in').addEventListener('click', () => setZoom(zoom + 0.5));
  $('btn-zoom-out').addEventListener('click', () => setZoom(zoom - 0.5));
  $('btn-zoom-fit').addEventListener('click', () => setZoom(1));

  const panel = $('import-panel');
  const openPanel = (open) => {
    panel.hidden = !open;
    $('btn-open-import').setAttribute('aria-expanded', String(open));
    if (open) {
      panel.scrollIntoView({ block: 'nearest' });
      $('import-textarea').focus();
    }
  };
  $('btn-open-import').addEventListener('click', () => openPanel(panel.hidden));
  $('btn-close-import').addEventListener('click', () => openPanel(false));
  $('btn-apply-import').addEventListener('click', () => importFlow($('import-textarea').value));
  $('import-file').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    // Oversized files are not read; the length check in parseImport reports them.
    $('import-textarea').value = file.size > MAX_IMPORT_CHARS * 4 ? ' '.repeat(MAX_IMPORT_CHARS + 1) : await file.text();
    importFlow($('import-textarea').value);
    event.target.value = '';
  });
  $('btn-restore-builtin').addEventListener('click', () => {
    mountFlow(app.builtin.spec, app.builtin.scenarios, false);
    $('import-error').hidden = true;
    $('import-success').textContent = '';
  });

  $('btn-export-svg').addEventListener('click', () => downloadFile(`saga-${app.scenarioId}.svg`, exportSvg(), 'image/svg+xml'));
  $('btn-export-json').addEventListener('click', () => downloadFile(`saga-${app.scenarioId}.json`, `${JSON.stringify(exportJson(), null, 2)}\n`, 'application/json'));

  const isTyping = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  document.addEventListener('keydown', (event) => {
    if (isTyping() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) player.toggle();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepNext();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepPrev();
    }
  });
  // Stops Space keyup from also clicking a focused button.
  document.addEventListener('keyup', (event) => { if (event.code === 'Space' && !isTyping()) event.preventDefault(); });

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const applyMotion = () => {
    root.dataset.reducedMotion = String(motion.matches);
    player.setReducedMotion(motion.matches);
    render();
  };
  motion.addEventListener('change', applyMotion);
  applyMotion();
}

async function init() {
  const { spec, scenarios, tokens } = await loadInputs();
  app.builtin = { spec, scenarios: scenarios.scenarios };
  app.tokens = tokens;
  applyTheme(tokens.defaultTheme || 'dark');

  const style = document.createElement('style');
  style.textContent = buildSvgStyle((token) => `var(${tokenToCssName(token)})`);
  document.head.appendChild(style);

  renderer = new SagaRenderer(document.getElementById('saga-canvas'));
  player = new SagaPlayer({
    stepDurationMs: tokens.motion?.stepDurationMs,
    onChange: render,
    onFrame: updateParticle
  });
  for (const button of document.querySelectorAll('[data-scenario]')) {
    const scenario = app.builtin.scenarios.find((s) => s.id === button.dataset.scenario);
    if (scenario) button.textContent = scenario.name;
  }
  mountFlow(spec, app.builtin.scenarios, false);
  bindEvents();

  window.__SAGA_APP__ = {
    getState,
    exportSvg,
    exportJson,
    setScenario,
    stepNext,
    stepPrev,
    reset,
    edgeKinds: Object.keys(EDGE_KINDS)
  };
  root.dataset.appReady = 'true';
}

init().catch((error) => {
  const banner = document.querySelector('[data-testid="load-error"]');
  banner.textContent = `页面初始化失败（请确认经静态 HTTP 服务访问）：${error.message}`;
  banner.hidden = false;
});
