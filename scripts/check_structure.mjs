#!/usr/bin/env node
/**
 * Clean-room structure, metadata, license & zero-external-URL verifier for b1-11747-svg-flowchart.
 * Usage: node scripts/check_structure.mjs [--check-license] [--check-meta]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const args = new Set(process.argv.slice(2));
const checkLicense = args.size === 0 || args.has("--check-license");
const checkMeta = args.size === 0 || args.has("--check-meta");

const REQUIRED_FILES = [
  "01-prompt/brief.md",
  "01-prompt/requirements_matrix.json",
  "02-inputs/saga-flow-spec.json",
  "02-inputs/scenarios.json",
  "02-inputs/design-tokens.json",
  "02-inputs/wireframe-reference.svg",
  "03-reference-app/index.html",
  "03-reference-app/src/styles.css",
  "03-reference-app/src/layout.js",
  "03-reference-app/src/renderer.js",
  "03-reference-app/src/engine.js",
  "03-reference-app/src/exporter.js",
  "03-reference-app/src/dataLoader.js",
  "03-reference-app/server.mjs",
  "03-reference-app/README.md",
  "03-reference-app/package.json",
  "04-rubric/rubric.md",
  "04-rubric/rubric.json",
  "LICENSE",
  "LICENSES.md",
  "PROVENANCE.md",
  "README.md",
  "package.json",
];

const errors = [];
const checks = [];

function record(id, ok, detail) {
  checks.push({ id, passed: ok, detail });
  if (!ok) errors.push(`[${id}] ${detail}`);
}

// 1. Required files non-empty
const missing = [];
for (const rel of REQUIRED_FILES) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    missing.push(rel);
  }
}
record(
  "required_files",
  missing.length === 0,
  missing.length === 0 ? `All ${REQUIRED_FILES.length} required files present and non-empty` : `Missing/empty: ${missing.join(", ")}`
);

// 2. JSON files parse cleanly
const jsonFiles = [
  "01-prompt/requirements_matrix.json",
  "02-inputs/saga-flow-spec.json",
  "02-inputs/scenarios.json",
  "02-inputs/design-tokens.json",
  "03-reference-app/package.json",
  "04-rubric/rubric.json",
  "package.json",
];
const parsedJson = {};
for (const rel of jsonFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  try {
    parsedJson[rel] = JSON.parse(fs.readFileSync(full, "utf8"));
    record(`json_${rel}`, true, "Valid JSON");
  } catch (err) {
    record(`json_${rel}`, false, `JSON parse error: ${err.message}`);
  }
}

// 3. Metadata & 30 binary rubric check
if (checkMeta && parsedJson["04-rubric/rubric.json"]) {
  const rub = parsedJson["04-rubric/rubric.json"];
  const m = rub.metadata || {};
  const crits = Array.isArray(rub.criteria) ? rub.criteria : [];
  const vis = crits.filter((c) => c.dimension === "visual").length;
  const func = crits.filter((c) => c.dimension === "functional").length;
  const quant = crits.filter((c) => c.dimension === "quantitative").length;
  const allBinary = crits.every((c) => c.type === "yes_no");
  const metaOk =
    m.category === "Visual Coding SVG 与动画" &&
    m.scene === "流程图演示" &&
    m.difficulty === "expert" &&
    m.unique_topic_id === "b1-11747-saga-flowchart-v1" &&
    crits.length === 30 &&
    vis === 10 &&
    func === 12 &&
    quant === 8 &&
    allBinary;
  record(
    "rubric_metadata",
    metaOk,
    `category=${m.category}, scene=${m.scene}, difficulty=${m.difficulty}, topic=${m.unique_topic_id}, criteria=${crits.length} (${vis}/${func}/${quant}), binary=${allBinary}`
  );
}

// 4. Spec & scenarios cardinality
if (parsedJson["02-inputs/saga-flow-spec.json"]) {
  const spec = parsedJson["02-inputs/saga-flow-spec.json"];
  const lanes = Array.isArray(spec.lanes) ? spec.lanes.length : 0;
  const nodes = Array.isArray(spec.nodes) ? spec.nodes.length : 0;
  const edges = Array.isArray(spec.edges) ? spec.edges.length : 0;
  record("spec_counts", lanes === 5 && nodes === 14 && edges >= 14, `lanes=${lanes}, nodes=${nodes}, edges=${edges}`);
}

if (parsedJson["02-inputs/scenarios.json"]) {
  const sc = parsedJson["02-inputs/scenarios.json"];
  const list = Array.isArray(sc) ? sc : Array.isArray(sc.scenarios) ? sc.scenarios : [];
  const ids = new Set(list.map((s) => s.id));
  const needed = ["happy_path", "inventory_compensation", "payment_retry_success", "circuit_breaker_manual_review"];
  const allPresent = needed.every((id) => ids.has(id));
  record("scenarios_4", allPresent && list.length >= 4, `found=${[...ids].join(", ")}`);
}

// 5. License, Provenance & zero external URLs in 03-reference-app
if (checkLicense) {
  const licPath = path.join(ROOT, "LICENSES.md");
  const provPath = path.join(ROOT, "PROVENANCE.md");
  const licTxt = fs.existsSync(licPath) ? fs.readFileSync(licPath, "utf8") : "";
  const provTxt = fs.existsSync(provPath) ? fs.readFileSync(provPath, "utf8") : "";
  const combined = licTxt + "\n" + provTxt;
  const hasMit = /MIT/i.test(combined);
  const hasGrant = /训练/.test(combined) && /评测/.test(combined) && /改写/.test(combined);
  const hasSha = /[0-9a-f]{64}/i.test(provTxt);
  const hasTopicId = provTxt.includes("b1-11747-saga-flowchart-v1");
  record("license_and_provenance", hasMit && hasGrant && hasSha && hasTopicId, `MIT=${hasMit}, grant(训练/评测/改写)=${hasGrant}, sha256=${hasSha}, topicId=${hasTopicId}`);

  // Zero external http(s):// runtime URLs inside 03-reference-app/ (allow xmlns http://www.w3.org/2000/svg and localhost in server.mjs)
  const appDir = path.join(ROOT, "03-reference-app");
  const urlHits = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === "node_modules") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(html|css|js|mjs|svg)$/i.test(ent.name)) {
        const text = fs.readFileSync(full, "utf8");
        const matches = text.match(/https?:\/\/[^\s"'`<>)]+/gi) || [];
        for (const u of matches) {
          if (u.startsWith("http://www.w3.org/2000/svg") || u.startsWith("http://www.w3.org/1999/xlink")) continue;
          if (ent.name === "server.mjs" && /^http:\/\/(127\.0\.0\.1|localhost)/i.test(u)) continue;
          urlHits.push(`${path.relative(ROOT, full)}: ${u}`);
        }
      }
    }
  }
  walk(appDir);
  record("zero_external_runtime_urls", urlHits.length === 0, urlHits.length === 0 ? "0 external URLs in 03-reference-app/" : `Found: ${urlHits.join("; ")}`);

  // Runtime package.json must have 0 dependencies
  const appPkg = parsedJson["03-reference-app/package.json"] || {};
  const depCount = Object.keys(appPkg.dependencies || {}).length;
  record("zero_runtime_dependencies", depCount === 0, `03-reference-app dependencies=${depCount}`);
}

const report = {
  script: "check_structure.mjs",
  passed: errors.length === 0,
  total: checks.length,
  passed_count: checks.filter((c) => c.passed).length,
  checks,
  errors,
};

console.log(JSON.stringify(report, null, 2));
process.exit(errors.length === 0 ? 0 : 1);
