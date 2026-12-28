// Trajectory computation (pure) and the playback clock. No DOM access at import time.

export const PARAM_LIMITS = Object.freeze({
  paymentLatencyMs: { min: 50, max: 3000 },
  timeoutThresholdMs: { min: 100, max: 3000 },
  maxRetries: { min: 0, max: 3 }
});

const DEFAULT_PARAMS = Object.freeze({ paymentLatencyMs: 420, timeoutThresholdMs: 1000, maxRetries: 2 });
const PRESET_IDS = ['happy_path', 'inventory_compensation', 'payment_retry_success', 'circuit_breaker_manual_review'];

export const scenarioList = (scenarios) => (Array.isArray(scenarios) ? scenarios : scenarios?.scenarios || []);

export function normalizeParams(params = {}, fallback = DEFAULT_PARAMS) {
  const out = {};
  for (const [key, { min, max }] of Object.entries(PARAM_LIMITS)) {
    const value = Math.round(Number(params?.[key] ?? fallback[key]));
    out[key] = Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback[key]));
  }
  return out;
}

/** Simulates the payment leg of the built-in saga for one parameter set. */
export function simulatePayment(spec, params) {
  const nodes = new Map(spec.nodes.map((n) => [n.id, n]));
  const lanes = new Map(spec.lanes.map((l) => [l.id, l]));
  const base = (id) => Math.round(Number(nodes.get(id)?.baseLatencyMs) || 0);
  const steps = [];
  const add = (nodeId, action, status, latencyMs, detail) => {
    const previous = steps[steps.length - 1];
    const edge = previous ? spec.edges.find((e) => e.from === previous.nodeId && e.to === nodeId) : null;
    steps.push({
      index: steps.length,
      nodeId,
      edgeId: edge ? edge.id : null,
      service: lanes.get(nodes.get(nodeId)?.lane)?.labelEn || nodes.get(nodeId)?.lane || '',
      action,
      status,
      latencyMs,
      detail
    });
  };

  const { paymentLatencyMs, timeoutThresholdMs, maxRetries } = params;
  const timedOut = paymentLatencyMs > timeoutThresholdMs;
  add('N01', '接收下单请求', 'success', base('N01'), '网关生成全局事务 ID');
  add('N02', '创建待付订单', 'success', base('N02'), '订单状态 PENDING');
  add('N03', '预占库存', 'success', base('N03'), '写入预占流水');
  add('N04', '校验库存', 'success', base('N04'), '库存充足，进入支付');

  return {
    steps,
    add,
    base,
    timedOut,
    timeoutThresholdMs,
    paymentLatencyMs,
    maxRetries
  };
}

function directSuccess(sim) {
  sim.add('N05', '发起支付扣款', 'success', sim.paymentLatencyMs, `渠道 ${sim.paymentLatencyMs}ms 返回`);
  sim.add('N06', '判定支付结果', 'success', sim.base('N06'), '扣款成功');
  return settle(sim, 'COMPLETED');
}

function settle(sim, terminalStatus) {
  sim.add('N09', '复式记账入账', 'success', sim.base('N09'), '借贷分录已平衡');
  sim.add('N10', '订单结算完成', 'success', sim.base('N10'), '订单状态 COMPLETED');
  return { steps: sim.steps, terminalStatus };
}

function timedOutAttempt(sim, attempt) {
  sim.add('N05', attempt ? `第 ${attempt} 次重试扣款` : '发起支付扣款', 'warning', sim.timeoutThresholdMs, `等待 ${sim.timeoutThresholdMs}ms 后超时`);
  sim.add('N06', '判定支付结果', 'warning', sim.base('N06'), '支付超时，结果未知');
}

function scheduleRetry(sim, attempt) {
  const backoff = sim.base('N08') * 2 ** (attempt - 1);
  sim.add('N07', '检查重试额度', 'retrying', sim.base('N07'), `第 ${attempt}/${sim.maxRetries} 次重试可用`);
  sim.add('N08', '幂等退避重试', 'retrying', backoff, `退避 ${backoff}ms，沿用原幂等键`);
}

function retrySuccess(sim) {
  timedOutAttempt(sim, 0);
  scheduleRetry(sim, 1);
  const recovered = Math.min(DEFAULT_PARAMS.paymentLatencyMs, sim.timeoutThresholdMs);
  sim.add('N05', '第 1 次重试扣款', 'success', recovered, `渠道恢复，${recovered}ms 返回`);
  sim.add('N06', '判定支付结果', 'success', sim.base('N06'), '扣款成功');
  return settle(sim, 'COMPLETED_AFTER_RETRY');
}

function circuitBreak(sim) {
  timedOutAttempt(sim, 0);
  for (let attempt = 1; attempt <= sim.maxRetries; attempt += 1) {
    scheduleRetry(sim, attempt);
    timedOutAttempt(sim, attempt);
  }
  sim.add('N07', '触发熔断', 'circuit_open', sim.base('N07'), `重试 ${sim.maxRetries} 次耗尽，熔断器开路`);
  sim.add('N11', '释放预占库存', 'compensated', sim.base('N11'), '按预占流水回补');
  sim.add('N12', '取消订单冲正', 'compensated', sim.base('N12'), '订单状态 CANCELLED');
  sim.add('N14', '挂起人工复核', 'manual_review', sim.base('N14'), '进入人工复核队列');
  return { steps: sim.steps, terminalStatus: 'MANUAL_REVIEW' };
}

function derive(spec, scenarioId, params) {
  const sim = simulatePayment(spec, params);
  if (!sim.timedOut) return directSuccess(sim);
  if (scenarioId === 'circuit_breaker_manual_review' || sim.maxRetries === 0) return circuitBreak(sim);
  return retrySuccess(sim);
}

export function countStatuses(steps) {
  const sets = { success: new Set(), compensated: new Set(), retrying: new Set(), circuit_open: new Set() };
  for (const step of steps) sets[step.status]?.add(step.nodeId);
  return {
    success: sets.success.size,
    compensated: sets.compensated.size,
    retried: sets.retrying.size,
    circuitBroken: sets.circuit_open.size
  };
}

export const sumLatency = (steps) => steps.reduce((total, step) => total + step.latencyMs, 0);

const unique = (values) => [...new Set(values.filter(Boolean))];

export function buildTrajectory(spec, scenarios, scenarioId, params) {
  const scenario = scenarioList(scenarios).find((s) => s.id === scenarioId);
  if (!scenario) throw new Error(`Unknown scenario: ${scenarioId}`);
  const defaults = normalizeParams(scenario.defaultParams, normalizeParams(spec.defaultParams));
  const effective = normalizeParams(params, defaults);
  const isDefault = Object.keys(PARAM_LIMITS).every((key) => effective[key] === defaults[key]);
  // Inventory failure never reaches payment, and custom scenarios have no payment model.
  const usePreset = isDefault || scenarioId === 'inventory_compensation' || !PRESET_IDS.includes(scenarioId);
  const result = usePreset
    ? { steps: scenario.steps.map((step) => ({ ...step })), terminalStatus: scenario.terminalStatus }
    : derive(spec, scenarioId, effective);

  return {
    scenarioId,
    params: effective,
    steps: result.steps,
    totalSteps: result.steps.length,
    totalLatencyMs: sumLatency(result.steps),
    terminalStatus: result.terminalStatus,
    visitedNodes: unique(result.steps.map((s) => s.nodeId)),
    visitedEdges: unique(result.steps.map((s) => s.edgeId)),
    counts: countStatuses(result.steps)
  };
}

/** Highlight state for the first `currentStep` steps of a trajectory. */
export function computeHighlights(steps, currentStep) {
  const done = steps.slice(0, currentStep);
  const nodeStatus = {};
  for (const step of done) nodeStatus[step.nodeId] = step.status;
  const current = done[done.length - 1];
  return {
    nodeStatus,
    visitedNodes: unique(done.map((s) => s.nodeId)),
    visitedEdges: unique(done.map((s) => s.edgeId)),
    activeNodeId: current?.nodeId || null,
    activeEdgeId: current?.edgeId || null,
    plannedNodes: unique(steps.map((s) => s.nodeId)),
    plannedEdges: unique(steps.map((s) => s.edgeId))
  };
}

/**
 * Playback clock. With motion enabled it runs on requestAnimationFrame and reports the fraction
 * travelled toward the next step; with reduced motion it advances in discrete timeouts.
 */
export class SagaPlayer {
  constructor({ stepDurationMs = 900, onChange, onFrame }) {
    this.stepDurationMs = stepDurationMs;
    this.onChange = onChange;
    this.onFrame = onFrame;
    this.totalSteps = 0;
    this.currentStep = 0;
    this.progress = 0;
    this.speed = 1;
    this.playing = false;
    this.reducedMotion = false;
    this.handle = null;
    this.timer = null;
    this.lastTime = null;
  }

  cancel() {
    if (this.handle !== null) cancelAnimationFrame(this.handle);
    if (this.timer !== null) clearTimeout(this.timer);
    this.handle = null;
    this.timer = null;
    this.lastTime = null;
  }

  schedule() {
    this.cancel();
    if (!this.playing) return;
    if (this.reducedMotion) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.advance();
        this.schedule();
      }, this.stepDurationMs / this.speed);
      return;
    }
    const tick = (time) => {
      if (!this.playing) return;
      if (this.lastTime !== null) {
        this.progress += (Math.max(0, time - this.lastTime) * this.speed) / this.stepDurationMs;
      }
      this.lastTime = time;
      if (this.progress >= 1) this.advance();
      if (!this.playing) return;
      this.onFrame(this.progress);
      this.handle = requestAnimationFrame(tick);
    };
    this.handle = requestAnimationFrame(tick);
  }

  advance() {
    this.progress = 0;
    this.currentStep = Math.min(this.totalSteps, this.currentStep + 1);
    if (this.currentStep >= this.totalSteps) {
      this.playing = false;
      this.cancel();
    }
    this.onChange();
  }

  play() {
    if (this.playing || !this.totalSteps) return;
    if (this.currentStep >= this.totalSteps) {
      this.currentStep = 0;
      this.progress = 0;
    }
    this.playing = true;
    // The first step has no incoming edge, so enter it at once and start travelling.
    if (this.currentStep === 0) this.advance();
    else this.onChange();
    this.schedule();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.cancel();
    this.onChange();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(step) {
    this.playing = false;
    this.cancel();
    this.progress = 0;
    this.currentStep = Math.min(this.totalSteps, Math.max(0, Math.round(step) || 0));
    this.onChange();
  }

  setTotal(total, { reset = false } = {}) {
    this.totalSteps = total;
    this.progress = 0;
    this.lastTime = null;
    if (reset) {
      this.playing = false;
      this.cancel();
      this.currentStep = 0;
    } else {
      this.currentStep = Math.min(this.currentStep, total);
      if (this.currentStep >= total && this.playing) {
        this.playing = false;
        this.cancel();
      }
    }
  }

  setReducedMotion(reduced) {
    this.reducedMotion = reduced;
    this.progress = 0;
    if (this.playing) this.schedule();
  }
}
