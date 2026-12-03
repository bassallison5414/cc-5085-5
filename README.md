# 工坊沙盘 · 双入口三岔带

可直接启动的带式输送沙盘。核心是一台确定性、逐拍推进的模拟内核：物料按格点交接，
两条入口支路公平轮转争用同一个汇入口，下游空位不足时堵塞沿带向上游回传。
同一套模拟逻辑既驱动画面上的逐拍占格图，也驱动 `node` 验收脚本。

## 运行

```bash
npm start          # http://localhost:4173/
npm test           # 9 个自动测试
npm run verify     # 计算端验收 + 手推/实际对照
```

无需安装依赖（仅用 Node 内置模块，要求 Node ≥ 20）。

## 玩法

- **选择案例**：`small-01`（手推小例）、`complex-01`（两条满带向空支路并入 + 下游慢带限流）、`full-branches-01`（专用满带例子）。
- **播放 / 单步 / 重置**：逐拍推进；空格播放暂停，→ 单步。
- **旋转岔口**：点岔口格或按钮切换 `rotation`。旋转改变“哪条支路直通”：
  `rotation=0` 时 A（左入口）直通、B 转弯；`rotation=1` 时 B 直通、A 转弯。
  直通件在汇入口滞留 1 拍，转弯件滞留 2 拍。
- **传送速度**：下拉框即设置出口带 `interval`（1/2/3 拍每格），直接参与推进调度。
- **同拍拔带**：立即拔掉 A 支路（`removeBelt`），该带上**尚未过交接点**的物料留在原位，
  点“取回”（`retrieveFromRemoved`）由原带取回；已过汇入口的物料不会被带回。
- **占格图**：每拍更新，颜色与物料一致；金色圆圈表示当前占在汇入口的物料。

## 语义

每个 tick：

1. 汇入口若有料，按 `dwell`（直通 1、转弯 2）与出口带节奏判断能否交出。
2. 汇入口空且闸门（`gateEvery`）开时，按 **等待时间 + 轮转游标** 仲裁两条支路；
   两路都有头件则严格交替。
3. 出口带按 `sinkEvery` 消费 head，并把格子整体前移一格。
4. 入口带前移一格；被占则堵塞波就地连续堆积（波头与格子所有权逐格对应）。
5. 触发源（可选）在入口带首格空出时补料。
6. 断言不变量：每件每拍至多一次位移、每格唯一持有者、波连续。

占格快照在 `Sim.snapshots` 中逐拍保存，视图与验收脚本读取同一份数据。

## 小例手推（`examples/small-01.json`）

A=左入口（blue-1 在 index 2），B=下入口（o-1 在 index 1），出口 right（1 拍/格），
`rotation=0`（A 直通），`gateEvery=1`，初始游标=直通 A。

| tick | 汇入口 | 事件 |
|---|---|---|
| 1 | o-1 | A 头件尚未到 head，故不 due；B 头件 due → 获准（转弯，滞留 2 拍）。同拍 A 前移到 3。 |
| 2 | o-1 | 转弯件至少 2 拍；A 前移到 head（4）。 |
| 3 | blue-1 | o-1 满 2 拍、出口 head 空 → 落 right[0]；游标翻 A，A 头件 due → 获准（直通，滞留 1 拍）。 |
| 4 | blue-1 | right[0] 仍被 o-1 占（o-1 于 t4 才前移）→ blue-1 等。 |
| 5 | — | right[0] 空 → blue-1 落 right[0]。 |
| 6 | — | blue-1 前移到 right[1]。 |

`examples/small-01.golden.json` 同时存“手推”与“实际”两份，`npm run verify` 逐拍比对（全部 MATCH）。

## 复杂案例（`examples/complex-01.json`）

两条入口满带（左 7 格、下 3 格）向空出口并入，出口带 3 拍/格。
可观察下游限流导致的堵塞回传、两路获准交替（`t1 A / t3 B / t9 A / t15 B …`），
以及“哪一步开始分岔”的判定：`compareRuns` 在首个不同的 `(tick, cell)` 处报告参考值与当前值。

## 验收项（视图与计算两端）

- `same-item-at-most-one-step-per-tick`：同一物件每拍最多前进一步。
- `one-owner-per-cell`：每格唯一持有者，与带槽位逐格一致。
- `blockage-wave-matches-ownership`：堵塞波连续且波头与所有权对应。
- `fair-rotation-between-ready-branches`：两路都有头件时获准严格轮转。
- `un-crossed-items-returnable-from-pulled-belt`：拔带同拍，未过交接点的物料能由原带取回。

网页右侧“验收 / 计算端”面板调用同一 `src/verify.js`，与 `npm run verify` 完全一致。

## 目录

```
src/geometry.js  方向、格点、配色
src/config.js    配置校验、拓扑、闸门/速度
src/sim.js       逐拍内核（仲裁、限流、回传、快照、拔带取回）
src/trace.js     占格渲染、轨迹导出
src/verify.js    验收判定（视图与脚本共用）
public/          画布视图
examples/        三个案例 + 小例金标
scripts/serve.js 静态服务
scripts/verify.js 计算端验收
test/            自动测试
```

## 说明

- 浏览器端已用 DOM 桩逐一驱动控件验证（HUD、占格图绘制调用、获准色卡、逐拍记录、
  旋转、调速、拔带/取回均更新）。当前容器无 root，无法安装 Chromium 所需系统库，
  故未做真实无头浏览器截图；页面与逻辑另有 `npm test` 与 `npm run verify` 覆盖。
