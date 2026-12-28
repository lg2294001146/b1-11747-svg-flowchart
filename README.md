# 订单与支付 Saga 补偿事务交互式 SVG 流程图

任务 `#02736`（`b1-11747-saga-flowchart-v1`）。用 5 条泳道、14 个节点演示订单结算、库存失败补偿、支付超时重试和熔断人工复核。纯原生 HTML、CSS、ES Modules 和 SVG，没有运行时依赖。

## 目录

| 目录 | 内容 |
|---|---|
| `01-prompt/` | 需求说明与需求矩阵 |
| `02-inputs/` | 流程定义、场景轨迹、设计令牌、结构线框图 |
| `03-reference-app/` | 可运行的参考实现 |
| `04-rubric/` | 30 条二值验收标准 |
| `scripts/` | 独立黑盒验证套件（结构、几何、SVG 导出、浏览器全检） |
| `evidence/` | 实测报告、示例导出 SVG 与多视口截图 |

## 启动

任选一种方式，在本目录执行：

```sh
node 03-reference-app/server.mjs
```

打开本机 8080 端口的根路径 `/`。可用环境变量 `PORT` 改端口。

```sh
python -m http.server 8080
```

打开本机 8080 端口的 `/03-reference-app/`。

页面需要经 HTTP 服务访问，直接双击 `index.html` 无法加载模块和输入数据。

## 验证

```sh
npm run verify
```

该命令依次运行 `scripts/` 下的结构与授权校验、离线几何零重叠校验、独立 SVG XML 导出校验及基于 Playwright Chromium 的 30 条二值 Rubric 全量浏览器校验，并输出 `evidence/report.json` 与桌面/移动视口截图。浏览器检查仅在开发期可选依赖 Playwright。

## 授权

代码与输入数据采用 MIT 许可证（`LICENSE`）。训练、评测与改写加工授权见 `LICENSES.md`，来源与指纹见 `PROVENANCE.md`。
