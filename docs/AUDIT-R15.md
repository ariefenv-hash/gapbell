# 第 15 轮 · 离散点误判更正：固定段必须完整

> 用户原话：「只有末端上离散点，它跟没有添加有何区别？而且我真正想说的是
> **两端的那个点，它超出了滑块的底层的区域**，离散点它中间的那一部分不是
> 多余的，正是有了中间的那一部分，才形成了一个完整的是**固定段**的，而不是
> 无级调换的说明。」
>
> 本文件是当前口径。`AUDIT-R14.md` 的 §1.1 与「离散点整体删除」结论
> **在此更正**，其余涟漪/按压裁决不变。

---

## 0. 我又把「默认值」当成了「禁令」

第 14 轮把 `slider/styles.xml` 的 `tickRadiusActive/Inactive=@null`
读成「官方 M3 滑块不该有整排刻度」，于是把 23 个点全删、只留末端
stop indicator。这是第 12 轮「把可选能力当默认」的**反向翻车**：
**把「默认关闭」误判成「禁止使用」**。

真源链重新通读后的准确口径：

| 证据 | 说明 |
|---|---|
| `Widget.Material3.Slider` `tickRadius*=@null` | 样式的**默认值**，不是禁令 |
| 同一样式 `tickColorActive` / `tickColorInactive` | M3 仍提供双色刻度资源 |
| `BaseSlider.java` `drawTicks()` / `isOverlappingThumb()` | 应用显式指定 tick 半径即启用 |
| `slider-dimens.xml` `mtrl_slider_tick_radius=1dp`、`mtrl_slider_tick_min_spacing=8dp` | 刻度几何与最小间距真值 |
| `Base.Widget.MaterialComponents.Slider` `tickRadius*=@dimen/mtrl_slider_tick_radius` | 由样式层显式打开的实例 |

所以：**应用层显式启用 tick 能力**，与真源一致；不是自造，也不是抄错版本。
用户要的产品语义是「固定段 / 离散档位」——点阵与 `step` 一一对应，
明确区别于无级连续调节。删到只剩末端 1 个点，等于把这套语义删没了。

## 1. 真正要修的 bug：两端点越界

第 12 轮 `paintSlider()` 的点坐标是 `x = i/(count-1) * trackW`：

- 首点 `cx=0`、末点 `cx=trackW`，`r=2` → 各有**一半圆落在
  `[0, trackW]` 之外**，而轨道是 16dp 高、`8px` 全圆角，
  端点处根本没有可以容纳这个圆的底层区域；
- `.sl-stop` 同样：`left: calc(100% - 16px)` + `margin-left:-2px`，
  圆心正好落在右端点，右半越出轨道 2px。

这就是用户看到的「两端的那个点超出了滑块的底层的区域」。
**中间的点从来不是问题**，不该被连坐删除。

## 2. 本轮改动

| 落点 | 第 14 轮 | 第 15 轮 |
|---|---|---|
| `.sl-ticks` 容器 / `make('sl-ticks')` | 删 | 恢复 |
| `paintSlider()` 点阵生成 | 删 | 恢复并重写 |
| 坐标 | `0 … trackW` | `inset … trackW-inset`（`inset=r=2`），首尾圆完整落在轨道内 |
| `r` | 2 | 2（4dp，同 `trackStopIndicatorSize`；应用层显式指定的 tick 半径） |
| 档数 | — | `Math.floor((max-min)/step)+1`，与 `step` 一一对应 |
| 抽稀 | — | `ceil(8/spacing)`，按真源 `mtrl_slider_tick_min_spacing=8dp` 防止连成实线 |
| 双色 | — | active=`on-primary` / inactive=`on-secondary-container`，对应 `tickColorActive/Inactive` |
| thumb 避让 | — | `isOverlappingThumb` 的 `±(gap+thumbWidth/2)=±8dp` 跳过 |
| 末端去重 | — | `stopVisible` 时跳过与 stop 重叠的末端 tick，避免两点叠一起 |
| `.sl-stop` | 越界 2px | `margin-left:-4px`，圆心内缩到 `trackW-2`，右缘恰为轨道右端 |
| 涟漪 / 开关 / 竖柄缩小 | 第 14 轮裁决 | **不变** |

**真源几何实测**（`set-focus`，`trackW=382`）：
`first.cx=2` / `last.cx=363.57` / `minX=0` / `maxX=365.57 ≤ 382` /
`stop 右缘 = 398 = shellW-16`。五个设置滑块与三路音量滑块全部满足。

## 3. 防再犯

- 真源断言改为**能力口径**：@null 标注「样式默认值（非禁令）」，
  并新增 `tickColorActive/Inactive`、`mtrl_slider_tick_min_spacing=8dp` 断言。
- 静态自检 +11 项：按 step 推导、`inset` 内缩、8dp 抽稀、thumb 避让、
  stop 去重、双色、`margin:-4px`、口径注释、本文档存在。
- 浏览器专项改为量**真实几何边界**：首尾圆 `minX>=0 && maxX<=trackW`、
  首点 `cx=r`、中间段有分布、thumb ±8dp 无点、stop 右缘不越轨道。
  不再写「离散点 === 0」这类与产品语义相反的断言。

## 4. 全量验证

```
静态 257 · 状态机 30 · 循环噪声 110 · 频谱 36 · 站点版本化 24
真 Chrome（源码 stub / 装配站点真实外联）
```

截图自查：滑块放大（首尾点在轨道内、中间固定段完整）、按压态、
设置弹窗全景，逐张 read 后交付。

## 5. 如实留口

- `r=2` 与 8dp 抽稀是应用层显式启用的 tick 配置，用于表达固定段；
  真源 `Widget.Material3.Slider` 默认 `@null` 不画，此处**明确标注为
  用户产品语义裁决 + 官方 drawTicks 能力**，不冒充逐值默认。
- Slider 的 DOM 视图仍是 Web 近似（未做 label/tooltip、五种 expressive 变体）。
- 沙盒出口对 `github.io` 整域 403，线上观感以 Pages CI 全绿 +
  装配站点真浏览器逐项验证为依据。
