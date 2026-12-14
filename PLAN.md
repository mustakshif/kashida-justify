# kashida-justify 技术规范与执行方案

面向Web端的零运行时依赖阿拉伯语两端对齐排版引擎。借鉴`@chenglou/pretext`的「预测量与纯算术排版解耦」架构以及`aidenybai/fast-justify`的「Knuth-Plass全局动态规划」思想，针对阿拉伯语强制连写特性重构弹性模型与双层DOM渲染层，替代浏览器原生仅拉宽词间空格的粗糙排版。

---

## 1. 核心术语界定

本文档及代码库统一锁定以下术语：

- **延展符（Tatweel）**：特指Unicode字符`U+0640`（`ـ`），用于水平拉长两个阿拉伯语连写字母之间的基线连接笔画。
- **字母簇（Letter Cluster）**：1个阿拉伯语基线字母及其后紧邻的所有组合音标（`U+064B`~`U+065F`、`U+0670`等）。插入延展符时，必须插在前置字母簇末尾（即组合音标之后），防止音标悬空错位。
- **连写段（Cursive Run）**：单个词内部物理相连的字母簇序列。由1个或多个双连字母（Dual-Joining）起始，以双连字母或1个右连字母（Right-Joining）终止。
- **延伸档位（`StretchOption`）**：单个词向排版求解器暴露的离散伸展候选项，包含实测净增像素宽度`deltaWidth`、美学代价`penalty`、可选行级配额分组`quotaGroup`及视觉渲染函数`renderVisual`。
- **双层DOM模式（`C-DOM`）**：将目标段落拆分为底层「视觉层」（设`aria-hidden="true"`，承载延展符渲染，屏蔽鼠标与无障碍树）与顶层「交互层」（设`color: transparent`，保留零修改原文，用纯内联`margin-inline-end`同步词宽，承接鼠标选区、页内搜索与屏幕阅读器）的默认渲染模式。
- **单层软折行模式（`Single-DOM`）**：仅使用单个`<p style="text-align: justify">`直接写入延展符的轻量可选模式，依赖`copy`与`dragstart`事件清洗剪贴板中的`U+0640`。

---

## 2. 架构红线与设计约束

实现过程中必须严格遵守以下6条硬约束：

1. **严禁破坏连写塑形**：禁止在任何模式下对阿拉伯语使用非零`letter-spacing`或`font-variant-ligatures: none`；禁止在词尾字母之后追加`U+0640`（会导致词尾形`fina`退化为词中形`medi`）；禁止拆散强制连字`لا`（`ل`后接`ا/أ/إ/آ/ٱ`）。
2. **严禁逐行块级硬换行**：禁止照搬`fast-justify`将每一行包裹为块级`<div>`或插入`<br>`的做法（会导致屏幕阅读器逐行停顿、跨行选区混入`\n`）。所有模式均采用单`<p style="text-align: justify">`自然软折行。
3. **软折行宽度不变量**：Knuth-Plass求解出的任意非末行，其在`word-spacing: 0`下的拉伸后总宽度$W_{\text{stretched}}$必须满足$W_{\text{stretched}} \le W_{\text{target}} - 0.5\text{px}$，严禁依赖负`word-spacing`压缩行宽，确保浏览器原生贪心软折行断点与动态规划断点100%重合。
4. **绕开2D Canvas的OpenType特性盲区**：浏览器`CanvasRenderingContext2D.measureText()`忽略CSS `font-feature-settings`与自定义`font-variation-settings`。当容器启用非默认字体特性时，必须切换至`contain: layout style paint`隔离DOM沙盒执行单次批量测量，严禁在循环中交替读写DOM引发同步回流。
5. **交互层纯内联对齐**：在`C-DOM`顶层透明交互层中，仅允许使用`display: inline`的`<span style="margin-inline-end: ${deltaWidth}px">`补偿词宽，禁止使用`display: inline-block`或`position: absolute`打碎段落无障碍树。
6. **风格特性与对齐引擎解耦**：引擎绝不黑盒猜测或擅自开启`swsh`、`cswh`、`ssXX`等字体特性，也不解析无人实现的OpenType `JSTF`表或滥用会令字形横向失真的`wdth`字宽轴。开发者在CSS中启用的特性作为既定输入被如实测量；按需激活变体特性的能力仅通过显式参数在v2扩展。

---

## 3. 目录与模块划分

```text
kashida-justify/
├── src/
│   ├── index.ts                 # 公开API导出（justify, prepare, layout）
│   ├── types.ts                 # 核心接口与配置类型定义
│   ├── arabic/
│   │   ├── joining.ts           # Unicode阿语连接分类表与parseClusters字母簇切分
│   │   └── naskh-rules.ts       # Naskh连写槽位扫描与P1~P3优先级评分
│   ├── measure/
│   │   ├── measurer.ts          # Canvas快通道 + contain隔离DOM沙盒单次批量测宽 + 缓存
│   │   └── providers.ts         # StretchProvider接口与v1 TatweelProvider实现（含单调性守卫）
│   ├── layout/
│   │   └── knuth-plass.ts       # 词内弹性Knuth-Plass动态规划与行内松弛量轮询分配
│   └── render/
│       ├── c-dom.ts             # C-DOM双层对齐渲染器与早断行内联<span>兜底
│       ├── single-dom.ts        # Single-DOM轻量单层渲染器与copy/dragstart清洗
│       └── observer.ts          # ResizeObserver热重排与document.fonts.ready生命周期管理
├── playground/                  # Vite交互调试页（多字体、栏宽拖拽、选区/搜索/读屏实测）
├── tests/
│   ├── unit/                    # 词法切分、槽位规则、DP求解纯函数单测（Vitest）
│   └── browser/                 # 真实浏览器测宽一致性、折行重合度与选区纯净度测试（Playwright）
├── PLAN.md
├── AGENTS.md
└── package.json
```

---

## 4. 核心接口设计

```ts
export interface StretchOption {
  /** 相比原词基准宽度 w0 的实测净增像素宽度（严格 > 0） */
  deltaWidth: number;
  /** 启用该档位的美学惩罚分（数值越小越优先） */
  penalty: number;
  /** 可选的行级配额组（例如 v2 变体特性限额 'alternate'） */
  quotaGroup?: string;
  /** 生成视觉层节点内容（插入 U+0640 或包裹特性 <span>） */
  renderVisual: (rawWord: string) => string | HTMLElement;
}

export interface PreparedWord {
  raw: string;
  isArabic: boolean;
  baseWidth: number;
  /** 按 deltaWidth 严格递增排列的可选延伸档位；不可延伸词为空数组 */
  options: StretchOption[];
}

export interface JustifyOptions {
  /** 渲染模式：默认 'c-dom'（双层零选区污染），可选 'single-dom'（单层轻量） */
  mode?: 'c-dom' | 'single-dom';
  /** 单个词借延展符最多加宽的宽度（em），默认 1.25。各字体 U+0640 宽度相差近 4 倍，上限与惩罚都按实测宽度计，而非按个数 */
  maxKashidaWidth?: number;
  /** 单个词最多插入的延展符个数（硬上限，决定测宽前生成多少档候选），默认 16 */
  maxTatweelsPerWord?: number;
  /** 词间空格允许的无惩罚温和伸展上限倍率，默认 1.22 */
  maxGentleSpaceRatio?: number;
  /** v2：显式指定用于行内补白的 OpenType 变体特性名或按优先级排列的列表（如 'jalt' | ['jalt', 'cswh', 'swsh']），不限词中词尾 */
  alternateFeatures?: string | string[];
  /** v2：单行允许激活 alternateFeatures 的最大次数，默认 1 */
  maxAlternatesPerLine?: number;
}

export interface JustifyController {
  /** 基于当前容器宽度重新运行纯算术 layout 与渲染 */
  relayout: () => void;
  /** 重新采样字体样式并重建测量缓存（字体或字号变更时调用） */
  reprepare: () => void;
  /** 卸载双层结构与监听器，完整还原原始 DOM */
  destroy: () => void;
}
```

---

## 5. 关键算法与工程机制细则

### 5.1 Naskh槽位扫描规则（`src/arabic/naskh-rules.ts`）
1. 用`Intl.Segmenter`（或空白符分词保留标点归属）提取词Token，剥离首尾标点后用`parseClusters`解析字母簇。
2. 按`DUAL_JOIN`（`بتثجحخسشصضطظعغفقكلمنهيئ`及波斯/乌尔都扩展`پچژکگی`）与`RIGHT_JOIN`（`اأإآٱدذرزوؤةى`）切分出所有长度$\ge 3$的连写段。
3. 遍历连写段内部相邻连接点`(left, right)`，过滤禁区：
   - `left.base === 'ل'`且`right.base`属于Alef集合（禁拆`لا`）；
   - 词以定冠词`ال`开头且`left`为第2个字母簇`ل`（规避`الـ`后紧接拉伸）。
4. 按以下权重打分，每词仅保留得分最高的一处槽位（同分取更靠近词尾的位置）：
   - **P1（高优，`penalty`基数低）**：`left`为`س / ش`；或连接点位于连写段倒数第1处且`right`属于宽收笔字母`ة ه ت ث ب ي ى ك ف ق`。
   - **P2（次优）**：`left`为`ص / ض / ط / ظ`；或连接点位于连写段倒数第1处且`right`为其他合法字母。
   - **P3（兜底）**：长度$\ge 4$的连写段内部其余双连位置。

### 5.2 双通道预测量与单调递增守卫（`src/measure/measurer.ts`）
1. **样式签名提取**：从目标段落（及内联样式子节点）读取`font`、`fontFeatureSettings`、`fontVariationSettings`、`fontVariantLigatures`、`fontVariantAlternates`，拼接为缓存命名空间`styleKey`。
2. **通道选择**：
   - 若所有高级特性属性均为`normal`，使用离屏`Canvas`测量整词宽度及空格净宽（由`measure("ا ا") - measure("اا")`标定真实阿语词间空格宽度）。
   - 若存在非`normal`特性，复用单例隐藏沙盒`<div data-kashida-sandbox>`（设`contain: layout style paint`），将所有未命中全局LRU缓存的词阶（$k=0, 1\dots m$）一次性生成`<span>`挂载，单次循环读取`getBoundingClientRect().width`后清空沙盒。
3. **单调递增守卫（防止`U+0640`冲掉开发者已开启的上下文花饰）**：
   - 依次比对实测宽度$w^{(0)}, w^{(1)}, \dots, w^{(m)}$。
   - 若$w^{(1)} \le w^{(0)} + 1.0\text{px}$（例如插入延展符破坏了开发者CSS中的`cswh`宽版花饰导致词宽不增反降），直接丢弃该词全部延伸档位（`options = []`），保护原有花饰字形。
   - 对后续阶数，一旦出现$w^{(k)} \le w^{(k-1)} + 0.5\text{px}$，立即截断更高阶试探。

### 5.3 词内弹性Knuth-Plass动态规划（`src/layout/knuth-plass.ts`）
1. 预处理词宽前缀和数组，使任意候选行`[i, j)`的基准总宽$W_{\text{base}}(i, j)$在$O(1)$时间内求得。
2. 状态转移枚举`j > i`：若`wordCount > 1`且$W_{\text{base}}(i, j) > W_{\text{target}} - 0.5\text{px}$，立即`break`剪枝（满足软折行不变量）。
3. 若`j === n`（末行）：不分配任何`StretchOption`，转移代价为常数微罚`+5`。
4. 若`j < n`（非末行）：待填补松弛量$\text{slack} = W_{\text{target}} - W_{\text{base}}(i, j)$。
   - 按行内候选词最优档位的单位像素代价（或优先级分层轮询）贪心步进选择`StretchOption`，每次步进需满足累计增量$\Delta W_{\text{added}} \le \text{slack} - 0.5\text{px}$且未超出`quotaGroup`行配额。
   - 剩余尾差$r = \text{slack} - \Delta W_{\text{added}}$由该行`gaps = j - i - 1`个词间空格均摊，计算等效词距倍率$\text{spaceRatio} = 1 + \frac{r}{\text{gaps} \times w_{\text{space}}}$。
   - 总坏度 = 词距偏离惩罚（当$\text{spaceRatio} > 1.06$后按偏离度三次方增长，超过`maxGentleSpaceRatio`急剧陡增）+ 激活档位的`penalty`之和。
5. 回溯最优路径输出每行的词切片、各词选中的`StretchOption`索引及拉伸后行总宽`stretchedLineWidth`。

### 5.4 `C-DOM`双层对齐与早断行兜底（`src/render/c-dom.ts`）
1. **早断行检测**：对第$m$行（非末行），检查是否满足：
   $$W_{\text{stretched}, m} + w_{\text{space}} + w_{\text{nextFirstWord}} > W_{\text{target}} + 1\text{px}$$
   （其中在视觉层$w_{\text{nextFirstWord}}$取下一行首词拉伸后宽度，在透明交互层亦等于首词加`margin-inline-end`后的占位宽度）。
   - **绝大多数常规行（满足上式）**：浏览器会自动在第$m$行末尾触发软折行。视觉层与交互层均只需将各行词以单个普通空格`" "`拼入同一个`<p>`中，无需任何行级包装标签。
   - **极少数主动早断行（不满足上式，如整行无可用槽位但DP为顾全下两行选择提前断行）**：仅对该行在视觉层和交互层同步包裹一个纯内联`<span style="word-spacing: ${safeSpacing}px">`（其中$\text{safeSpacing} = \frac{W_{\text{target}} - 0.6 - W_{\text{stretched}, m}}{\text{gaps}}$），将该行物理占位精确撑满以触发软折行，仍不使用任何块级`<div>`或`<br>`。
2. **富文本行内样式保留**：若原始`<p>`包含`<a>`、`<strong>`、`<em>`、`<span>`等内联元素，解析时保留DOM树路径映射：
   - 视觉层克隆原内联骨架，在文本叶子节点写入带`\u0640`的字符串（设`pointer-events: none`）；
   - 交互层保留原内联骨架与真实可点击的`<a>`事件热区，设文字`color: transparent`（同时保留`::selection`可见背景色），对被拉伸词所在的文本片段包裹`<span style="margin-inline-end: ${deltaWidth}px">`。

---

## 6. 分阶段实施路线与验收门禁

### Phase 1：阿拉伯语词法与Naskh槽位规则库
- **任务**：初始化TypeScript + Vite + Vitest工程；实现`joining.ts`与`naskh-rules.ts`。
- **验收门禁**：单测100%覆盖以下用例：
  - `فلا`、`الكلمات`、`الوصلات`绝不在`ل`与`ا`之间产出槽位；
  - `دار`、`ورد`、`إنسان`（末字孤立）产出`null`；
  - 带密集音标词（如`مُتَنَاغِمًا`、`بِجَمَالِ`）插入点精确落在前置字母的组合音标之后；
  - `تستخدم`、`السطر`优先命中`س`后P1槽位，`العربية`、`فائقة`优先命中`ـة`前P1槽位。

### Phase 2：双通道预测量器与单调性守卫
- **任务**：实现`measurer.ts`与`TatweelProvider`；搭建Playwright真实Chromium/WebKit测试环境。
- **验收门禁**：
  - 常规样式下确认零DOM节点挂载（纯Canvas通道）；
  - 容器设置`font-feature-settings: "ss01" 1`或`"cswh" 1`时自动切入隔离沙盒，单段`prepare()`仅触发1次沙盒`getBoundingClientRect`批量读取，且测得宽度与真实DOM渲染误差`<0.1px`；
  - 模拟插符后词宽缩水的异常字形，验证单调递增守卫自动将该词`options`置空。

### Phase 3：词内弹性Knuth-Plass求解器
- **任务**：实现`knuth-plass.ts`。
- **验收门禁**：
  - 在`200px`~`600px`连续步进宽度测试下，所有非末行输出严格满足$W_{\text{stretched}} \le W_{\text{target}} - 0.5\text{px}$；
  - 对比贪心空格对齐，测试语料平均最大词距倍率从$>1.8\times$收敛至$\le 1.25\times$；
  - 100词阿拉伯语段落单次`layout()`纯算术耗时`<0.3ms`。

### Phase 4：`C-DOM`与`Single-DOM`渲染器及控制器
- **任务**：实现`c-dom.ts`、`single-dom.ts`、`observer.ts`及顶层`justify()`入口，支持富文本内联节点与`destroy()`还原。
- **验收门禁**：
  - **折行重合度**：在Chromium与WebKit中，遍历每一行首尾词在视觉层与透明交互层的`Range.getClientRects()`，逐行Y坐标与词首X坐标偏差`<0.5px`；
  - **选区纯净度**：`C-DOM`模式下跨多行选中文本，`window.getSelection().toString()`严格等于原始输入字符串（零`U+0640`、零`\n`）；
  - **无障碍结构**：检查Accessibility Tree，目标段落内部仅暴露唯一一个连续`paragraph`节点，无任何多余块级分割或重复文本；
  - **页内搜索**：Chrome、Safari、Firefox下对被拉长词执行原生搜索，均能命中且高亮框位置覆盖底层视觉字形。

### Phase 5：交互式Playground与v2 `FeatureProvider`扩展验证
- **任务**：构建`playground/`可视化对比工作台（支持切换*Amiri*、*Noto Naskh Arabic*、*Cairo*、系统*Geeza Pro*，实时拖拽栏宽、切换开启/关闭标记浮层、检查双层透视对齐）；在不改动`knuth-plass.ts`与`c-dom.ts`的前提下，接入`alternateFeatures`可选Provider验证架构扩展性。
- **验收门禁**：高分屏（2x/3x DPR）与125%缩放比下无字形拼接白缝、无选区偏移、深浅色主题切换瞬间自适应，构建产物gzip体积`<5KB`。
