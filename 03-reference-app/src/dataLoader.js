// Loads the bundled inputs and validates imported flow definitions.
import { scenarioList } from './engine.js';

const NODE_KINDS = ['start', 'service', 'gateway', 'compensation', 'terminal'];
const EDGE_KIND_NAMES = ['forward', 'retry', 'compensation', 'circuit_break'];
const PORTS = ['left', 'right', 'top', 'bottom'];
const STEP_STATUSES = ['success', 'warning', 'retrying', 'compensated', 'circuit_open', 'manual_review'];
const ID_PATTERN = /^[A-Za-z0-9_.-]{1,40}$/;
export const MAX_IMPORT_CHARS = 500_000;

async function fetchJson(name) {
  // Both layouts resolve: server root (./02-inputs) and repository root (../02-inputs).
  // Try the one that matches the URL first so the normal case logs no 404.
  const fromRepoRoot = location.pathname.includes('/03-reference-app/');
  const bases = fromRepoRoot ? ['../02-inputs/', './02-inputs/'] : ['./02-inputs/', '../02-inputs/'];
  let failure = null;
  for (const base of bases) {
    try {
      const response = await fetch(`${base}${name}`, { cache: 'no-store' });
      if (response.ok) return await response.json();
      failure = new Error(`${name}: HTTP ${response.status}`);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

export async function loadInputs() {
  const [spec, scenarios, tokens] = await Promise.all(
    ['saga-flow-spec.json', 'scenarios.json', 'design-tokens.json'].map(fetchJson));
  return { spec, scenarios, tokens };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max = 200) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** Tarjan's strongly connected components. */
function components(ids, edges) {
  const next = new Map(ids.map((id) => [id, []]));
  for (const edge of edges) next.get(edge.from).push(edge.to);
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const result = [];
  const visit = (id) => {
    index.set(id, index.size);
    low.set(id, index.get(id));
    stack.push(id);
    onStack.add(id);
    for (const to of next.get(id)) {
      if (!index.has(to)) {
        visit(to);
        low.set(id, Math.min(low.get(id), low.get(to)));
      } else if (onStack.has(to)) {
        low.set(id, Math.min(low.get(id), index.get(to)));
      }
    }
    if (low.get(id) === index.get(id)) {
      const group = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        group.push(member);
      } while (member !== id);
      result.push(group);
    }
  };
  ids.forEach((id) => { if (!index.has(id)) visit(id); });
  return result;
}

export function validateSpec(spec) {
  const errors = [];
  if (!isObject(spec)) return { ok: false, errors: ['根节点必须是 JSON 对象'] };
  for (const [key, max] of [['lanes', 12], ['nodes', 100], ['edges', 200]]) {
    if (!Array.isArray(spec[key]) || (key !== 'edges' && !spec[key].length)) errors.push(`缺少字段或为空数组：${key}`);
    else if (spec[key].length > max) errors.push(`${key} 数量超过上限 ${max}`);
    else if (!spec[key].every(isObject)) errors.push(`${key} 的每一项必须是对象`);
  }
  if (errors.length) return { ok: false, errors };

  const uniqueIds = (items, name) => {
    const seen = new Set();
    for (const item of items) {
      if (typeof item.id !== 'string' || !ID_PATTERN.test(item.id)) errors.push(`${name} 缺少合法 id（字母、数字、_ . -）`);
      else if (seen.has(item.id)) errors.push(`${name} id 重复：${item.id}`);
      seen.add(item.id);
    }
    return seen;
  };
  const laneIds = uniqueIds(spec.lanes, '泳道');
  const nodeIds = uniqueIds(spec.nodes, '节点');
  uniqueIds(spec.edges, '连线');

  for (const lane of spec.lanes) {
    if (!isText(lane.label)) errors.push(`泳道 ${lane.id} 缺少 label`);
    if (!Number.isFinite(lane.order)) errors.push(`泳道 ${lane.id} 缺少数值字段 order`);
  }
  const cells = new Set();
  for (const node of spec.nodes) {
    if (!laneIds.has(node.lane)) errors.push(`节点 ${node.id} 引用了未知泳道：${node.lane}`);
    if (!Number.isInteger(node.col) || node.col < 0 || node.col > 30) errors.push(`节点 ${node.id} 的 col 必须是 0-30 的整数`);
    if (!NODE_KINDS.includes(node.kind)) errors.push(`节点 ${node.id} 的 kind 无效`);
    if (!isText(node.label)) errors.push(`节点 ${node.id} 缺少 label`);
    const cell = `${node.lane}:${node.col}`;
    if (cells.has(cell)) errors.push(`节点 ${node.id} 与其他节点占用同一泳道列位置`);
    cells.add(cell);
  }
  if (!spec.nodes.some((n) => n.kind === 'start')) errors.push('缺少 start 类型的起始节点');
  for (const edge of spec.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) errors.push(`连线 ${edge.id} 引用了未知节点：${edge.from} -> ${edge.to}`);
    else if (edge.from === edge.to) errors.push(`连线 ${edge.id} 是非法自环`);
    if (!EDGE_KIND_NAMES.includes(edge.kind)) errors.push(`连线 ${edge.id} 的 kind 无效`);
    for (const port of [edge.fromPort, edge.toPort]) {
      if (port !== undefined && !PORTS.includes(port)) errors.push(`连线 ${edge.id} 的端口无效：${port}`);
    }
    if (edge.label !== undefined && (typeof edge.label !== 'string' || edge.label.length > 40)) errors.push(`连线 ${edge.id} 的 label 无效`);
  }
  if (errors.length) return { ok: false, errors };

  const ids = spec.nodes.map((n) => n.id);
  if (components(ids, spec.edges.filter((e) => e.kind === 'forward')).some((g) => g.length > 1)) {
    errors.push('检测到非法环路：正向 (forward) 连线构成了纯环');
  }
  for (const group of components(ids, spec.edges)) {
    if (group.length < 2) continue;
    const members = new Set(group);
    if (!spec.edges.some((e) => members.has(e.from) && !members.has(e.to))) {
      errors.push(`检测到非法纯环路（无出口）：${group.join(', ')}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** True when every step of every scenario refers to a matching node and edge in `spec`. */
export function scenariosMatchSpec(spec, scenarios) {
  const nodeIds = new Set(spec.nodes.map((n) => n.id));
  const edges = new Map(spec.edges.map((e) => [e.id, e]));
  const list = scenarioList(scenarios);
  const transitions = new Set(spec.edges.map((e) => `${e.from}>${e.to}`));
  return list.length > 0 && list.every((scenario) => isObject(scenario) && isText(scenario.id)
    && Array.isArray(scenario.steps) && scenario.steps.length > 0
    && scenario.steps.every((step, i) => {
      if (!isObject(step) || !nodeIds.has(step.nodeId) || !STEP_STATUSES.includes(step.status)) return false;
      if (!Number.isInteger(step.latencyMs) || step.latencyMs < 0) return false;
      if (!step.edgeId) return true;
      const edge = edges.get(step.edgeId);
      return Boolean(edge) && edge.to === step.nodeId && edge.from === scenario.steps[i - 1]?.nodeId
        && transitions.has(`${edge.from}>${edge.to}`);
    }));
}

/** The built-in parameter model needs the built-in node ids and transitions. */
export function supportsBuiltinModel(spec, builtinSpec) {
  const nodes = new Set(spec.nodes.map((n) => n.id));
  const transitions = new Set(spec.edges.map((e) => `${e.from}>${e.to}`));
  return builtinSpec.nodes.every((n) => nodes.has(n.id)) && builtinSpec.edges.every((e) => transitions.has(`${e.from}>${e.to}`));
}

/** A single walk along forward edges, for flows that ship without scenarios. */
export function walkScenario(spec) {
  let node = spec.nodes.find((n) => n.kind === 'start');
  let edge = null;
  const seen = new Set();
  const steps = [];
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    const latency = Math.round(Number(node.baseLatencyMs));
    steps.push({
      index: steps.length,
      nodeId: node.id,
      edgeId: edge ? edge.id : null,
      service: spec.lanes.find((l) => l.id === node.lane)?.labelEn || node.lane,
      action: node.label,
      status: 'success',
      latencyMs: Number.isFinite(latency) && latency >= 0 ? latency : 10,
      detail: String(node.description || '自定义流程步骤')
    });
    const current = node.id;
    edge = spec.edges.find((e) => e.from === current && e.kind === 'forward');
    node = edge ? spec.nodes.find((n) => n.id === edge.to) : null;
  }
  return {
    id: 'custom_path',
    name: '自定义流程主干',
    description: '沿 forward 连线生成',
    defaultParams: spec.defaultParams,
    terminalStatus: 'COMPLETED',
    steps
  };
}

/** Parses pasted or uploaded text. Returns `{ spec, scenarios|null }` or throws with a readable message. */
export function parseImport(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('请粘贴或选择一个 JSON 配置');
  if (text.length > MAX_IMPORT_CHARS) throw new Error('JSON 超过 500 KB 上限');
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`JSON 语法错误：${error.message}`);
  }
  const spec = isObject(data?.spec) ? data.spec : data;
  const { ok, errors } = validateSpec(spec);
  if (!ok) throw new Error(`校验失败：${errors.slice(0, 4).join('；')}`);
  let scenarios = null;
  if (data.scenarios !== undefined) {
    if (!scenariosMatchSpec(spec, data.scenarios)) throw new Error('校验失败：scenarios 缺字段或引用了未知节点/连线');
    scenarios = scenarioList(data.scenarios);
  }
  return { spec, scenarios };
}
