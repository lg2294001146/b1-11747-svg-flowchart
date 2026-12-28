#!/usr/bin/env node
/**
 * Clean-room standalone SVG export & wireframe XML verifier for b1-11747-svg-flowchart.
 * Asserts QUANT-01: exported SVG and wireframe-reference.svg are strict well-formed XML,
 * contain <defs>, inlined <style>, >= 14 nodes, and zero external URLs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const errors = [];
const checks = [];
const rec = (id, ok, detail) => {
  checks.push({ id, passed: ok, detail });
  if (!ok) errors.push(`[${id}] ${detail}`);
};

// Lightweight strict XML balanced-tag validator (handles comments, CDATA, XML decl, self-closing tags)
function validateXmlStrict(xml) {
  let s = xml.replace(/^\uFEFF/, "").trim();
  if (s.startsWith("<?xml")) {
    const end = s.indexOf("?>");
    if (end < 0) return { ok: false, error: "Unterminated XML declaration" };
    s = s.slice(end + 2).trim();
  }
  s = s.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const stack = [];
  const tagRe = /<\/?([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let lastIdx = 0;
  let m;
  let rootCount = 0;
  while ((m = tagRe.exec(s)) !== null) {
    const between = s.slice(lastIdx, m.index);
    if (stack.length === 0 && between.trim().length > 0) {
      return { ok: false, error: `Unexpected text outside root: ${between.slice(0, 40)}` };
    }
    // Check unescaped '<' in text
    if (between.includes("<")) {
      return { ok: false, error: `Malformed tag near index ${m.index}: ${between.slice(0, 40)}` };
    }
    const full = m[0];
    const name = m[1];
    const selfClose = m[3] === "/";
    if (full.startsWith("</")) {
      if (stack.length === 0 || stack[stack.length - 1] !== name) {
        return { ok: false, error: `Mismatched closing tag </${name}> (expected </${stack[stack.length - 1] || "EOF"}>)` };
      }
      stack.pop();
    } else if (!selfClose) {
      if (stack.length === 0) rootCount++;
      stack.push(name);
    } else if (stack.length === 0) {
      rootCount++;
    }
    lastIdx = tagRe.lastIndex;
  }
  if (s.slice(lastIdx).trim().length > 0) {
    return { ok: false, error: `Trailing content after root element` };
  }
  if (stack.length > 0) {
    return { ok: false, error: `Unclosed tags: ${stack.join(", ")}` };
  }
  if (rootCount !== 1) {
    return { ok: false, error: `Expected 1 root element, got ${rootCount}` };
  }
  return { ok: true };
}

function findExternalUrls(svg) {
  const hits = svg.match(/https?:\/\/[^\s"'`<>)]+/gi) || [];
  return hits.filter((u) => !u.startsWith("http://www.w3.org/2000/svg") && !u.startsWith("http://www.w3.org/1999/xlink"));
}

// 1. Validate 02-inputs/wireframe-reference.svg
const wfPath = path.join(ROOT, "02-inputs", "wireframe-reference.svg");
const wfSvg = fs.readFileSync(wfPath, "utf8");
const wfXml = validateXmlStrict(wfSvg);
const wfExt = findExternalUrls(wfSvg);
rec("wireframe_xml", wfXml.ok && wfExt.length === 0, wfXml.ok ? `Valid XML, externalUrls=${wfExt.length}` : wfXml.error);

// 2. Validate exporter.js offline SVG export
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, "02-inputs", "saga-flow-spec.json"), "utf8"));
const tokens = JSON.parse(fs.readFileSync(path.join(ROOT, "02-inputs", "design-tokens.json"), "utf8"));
const layoutMod = await import(pathToFileURL(path.join(ROOT, "03-reference-app", "src", "layout.js")).href);
const exporterMod = await import(pathToFileURL(path.join(ROOT, "03-reference-app", "src", "exporter.js")).href);

const layout = (layoutMod.computeLayout || layoutMod.default)(spec);
const buildFn = exporterMod.buildStandaloneSvgFromLayout || exporterMod.exportSvgFromLayout;
if (typeof buildFn !== "function") {
  rec("exporter_offline_fn", false, "exporter.js must export buildStandaloneSvgFromLayout(layout, tokens, state)");
} else {
  const svgOut = buildFn(layout, tokens.dark || tokens.themes?.dark || tokens, {
    theme: "dark",
    scenarioId: "happy_path",
    visitedNodes: ["N01", "N02", "N03"],
    visitedEdges: [],
  });
  const xmlRes = validateXmlStrict(svgOut);
  const hasDefs = /<defs[\s>]/i.test(svgOut);
  const hasStyle = /<style[\s>]/i.test(svgOut);
  const nodeMatches = svgOut.match(/data-node-id="[^"]+"/g) || [];
  const extUrls = findExternalUrls(svgOut);
  rec(
    "QUANT-01-OFFLINE",
    xmlRes.ok && hasDefs && hasStyle && nodeMatches.length >= 14 && extUrls.length === 0,
    `xmlOk=${xmlRes.ok}${xmlRes.error ? "(" + xmlRes.error + ")" : ""}, defs=${hasDefs}, style=${hasStyle}, nodes=${nodeMatches.length}, extUrls=${extUrls.length}`
  );
  const evDir = path.join(ROOT, "evidence");
  fs.mkdirSync(evDir, { recursive: true });
  fs.writeFileSync(path.join(evDir, "sample-export.svg"), svgOut, "utf8");
}

const report = {
  script: "verify_svg_export.mjs",
  passed: errors.length === 0,
  checks,
  errors,
};
console.log(JSON.stringify(report, null, 2));
process.exit(errors.length === 0 ? 0 : 1);
