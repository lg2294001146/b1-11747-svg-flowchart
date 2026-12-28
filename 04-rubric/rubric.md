# 验收 Rubric（30 条二值可判定标准）

- **类别**：`Visual Coding SVG 与动画`
- **场景**：`流程图演示`
- **难度**：`expert`（任务编号 `#02736`）
- **唯一选题指纹**：`b1-11747-saga-flowchart-v1`
- **判定方式**：每条标准均为严格「是 / 否」（`PASS / FAIL`）客观可复现断言，全部 30 条均可通过 `npm run verify` 自动化校验。

---

## 一、视觉质量（10 条）

| 编号 | 达标条件（是 / 否） | 校验方式 |
|---|---|---|
| `VIS-01` | 完整渲染全部 14 个 Saga 节点，且任意两节点 SVG `getBBox()` 交集面积严格 `== 0`。 | `verify_geometry.mjs` + `verify_browser.mjs` |
| `VIS-02` | 所有有向边末端（含箭头 marker）距目标节点端口锚点欧氏距离 `<= 2px`。 | `verify_geometry.mjs` + `verify_browser.mjs` |
| `VIS-03` | 所有节点内主标题与状态标签文本 `getBBox()` 完整落于所属节点边界之内，无溢出。 | `verify_geometry.mjs` + `verify_browser.mjs` |
| `VIS-04` | 5 条服务泳道均带独立背景与标题，且各节点准确位于其归属泳道纵坐标区间内。 | `verify_geometry.mjs` + `verify_browser.mjs` |
| `VIS-05` | 条件网关以菱形呈现、常规服务动作以圆角矩形呈现、终态节点具备双边框/终态徽章区分。 | `verify_browser.mjs` |
| `VIS-06` | 补偿回边与重试回边采用通道偏移正交避让布线，不穿透非端点节点外接矩形。 | `verify_geometry.mjs` |
| `VIS-07` | 补偿回边与正向主干边在色相与 `stroke-dasharray` 虚实样式上明确区分，并附完整图例。 | `verify_browser.mjs` |
| `VIS-08` | 桌面视口 `1440×900` 下主页面 `scrollWidth <= clientWidth`，无横向溢出。 | `verify_browser.mjs` |
| `VIS-09` | 移动视口 `390×844` 下主页面 `scrollWidth <= clientWidth`，核心控件可正常点击。 | `verify_browser.mjs` |
| `VIS-10` | 深/浅双主题切换按 `design-tokens.json` 生效，节点文字与背景对比度 `>= 4.5:1`。 | `verify_browser.mjs` |

---

## 二、功能与交互（12 条）

| 编号 | 达标条件（是 / 否） | 校验方式 |
|---|---|---|
| `FUNC-01` | 支持在 4 条预设 Saga 场景间自由切换。 | `verify_browser.mjs` |
| `FUNC-02` | 4 条场景执行至终态后的已访问节点、边及终态标签与 `scenarios.json` 预期完全一致。 | `verify_browser.mjs` |
| `FUNC-03` | 顶部/侧栏状态计数卡与累计延迟在 4 条场景下均与当前步骤状态严格一致。 | `verify_browser.mjs` |
| `FUNC-04` | 播放/暂停与倍速（`0.5x`/`1x`/`2x`/`4x`）真实驱动粒子沿边移动并自动推进一步；暂停即静止。 | `verify_browser.mjs` |
| `FUNC-05` | 单步前进/后退精确步进与回退，高亮节点、事件日志高亮行与累计延迟完全同步恢复。 | `verify_browser.mjs` |
| `FUNC-06` | 键盘快捷键 `Space`、`ArrowRight`、`ArrowLeft` 在非输入焦点下全部生效。 | `verify_browser.mjs` |
| `FUNC-07` | 支付延迟、超时阈值、最大重试次数参数滑块实时重算耗时与激活分支（超时翻转触发重试/熔断）。 | `verify_browser.mjs` |
| `FUNC-08` | 点击任意 SVG 节点打开/更新详情抽屉，展示泳道、类型、SLA 阈值、补偿动作与当前状态。 | `verify_browser.mjs` |
| `FUNC-09` | 自定义流程 JSON 导入支持合法热加载；语法错、缺字段或非法纯环路显示错误提示不白屏且保留原图。 | `verify_browser.mjs` |
| `FUNC-10` | 主题切换按钮立即切换 `data-theme` 与变量，不丢失当前场景与步骤进度。 | `verify_browser.mjs` |
| `FUNC-11` | `prefers-reduced-motion: reduce` 下停止连续粒子平移动画，保留步骤高亮与单步跳转功能。 | `verify_browser.mjs` |
| `FUNC-12` | 导出 `.svg` 与导出 `.json` 按钮可正常触发产物生成并输出完整数据。 | `verify_svg_export.mjs` + `verify_browser.mjs` |

---

## 三、定量指标（8 条）

| 编号 | 达标条件（是 / 否） | 校验方式 |
|---|---|---|
| `QUANT-01` | 导出独立 `.svg` 严格 XML 零错误解析，含 `<defs>`、内联 `<style>`、`>= 14` 节点，零外部 URL。 | `verify_svg_export.mjs` + `verify_browser.mjs` |
| `QUANT-02` | 导出 `.json` 含 `scenarioId`、`params`、`steps`（`>= 4`）、`totalLatencyMs` 与 `terminalStatus`。 | `verify_browser.mjs` |
| `QUANT-03` | 动画进度百分比与事件日志当前步骤进度绝对误差 `<= 1%`。 | `verify_browser.mjs` |
| `QUANT-04` | 全流程第三方网络请求数严格 `== 0`。 | `verify_browser.mjs` |
| `QUANT-05` | 连续切换 4 场景 × 5 轮（20 次）后，SVG DOM 节点数相对基准波动 `<= 2%`。 | `verify_browser.mjs` |
| `QUANT-06` | 全流程浏览器 `console.error` 与未捕获 `pageerror` 总数严格 `== 0`。 | `verify_browser.mjs` |
| `QUANT-07` | 参数扰动重算轨迹耗时 `<= 50ms`，且累计延迟等于激活步骤 `latencyMs` 精确整数之和。 | `verify_browser.mjs` |
| `QUANT-08` | 四件套结构完整，运行时源码零外部 `http(s)://` 引用，授权声明与 SHA-256 指纹齐全。 | `check_structure.mjs` |
