/**
 * 单个词向排版求解器暴露的离散伸展候选项。
 * 解耦具体延伸手段（v1 U+0640 延展符 / v2 显式 OpenType 变体特性），
 * 使 Knuth-Plass 求解器与 C-DOM 交互层无需感知底层字形机制。
 */
export interface StretchOption {
  /** 相比原词基准宽度 baseWidth 的实测净增像素宽度（严格 > 0） */
  deltaWidth: number;
  /** 启用该档位的美学惩罚分（数值越小越优先） */
  penalty: number;
  /** 可选的行级配额组（例如 v2 变体特性限额 'alternate'） */
  quotaGroup?: string;
  /** 产生该档位的 OpenType 特性标签（仅变体特性档位） */
  featureTag?: string;
  /** 生成 C-DOM 底层视觉层的渲染结果 */
  renderVisual: (rawWord: string) => string | HTMLElement;
}

export interface PreparedWord {
  /** 含附着标点的原始词字符串 */
  raw: string;
  /** 是否包含可参与阿语排版的阿拉伯字母 */
  isArabic: boolean;
  /** 当前字体与 CSS 特性下的实测原词基准宽度（px） */
  baseWidth: number;
  /** 按 deltaWidth 严格单调递增排列的延伸档位；刚性词为空数组 */
  options: StretchOption[];
  /** A forced line break (`<br>`) follows this word: it always ends a line */
  forcedBreakAfter?: boolean;
  /** 词首最外侧开引号或开括号的实测宽度（px）：该词位于行首时可悬挂出行首边界 */
  hangStart?: number;
  /** 词尾最外侧那一个句读、闭引号或闭括号的实测宽度（px）：该词位于两端对齐行末时可悬挂出行末边界 */
  hangEnd?: number;
  /** 该词之后那个空格的实测宽度（px），仅在与 spaceWidth 不同时给出（如拉丁词后的空格） */
  spaceAfter?: number;
}

export interface PreparedParagraph {
  words: PreparedWord[];
  /** 当前字体环境下的实测词间标准空格宽度（px） */
  spaceWidth: number;
  /** 字体与 OpenType 特性缓存签名 */
  styleSignature: string;
}

export interface LineLayout {
  words: PreparedWord[];
  /** 与 words 等长；null 表示该词保持原宽，非 null 为选中的延伸档位 */
  selectedOptions: Array<StretchOption | null>;
  /** 该行在 word-spacing: 0 下应用延伸档位后的总像素宽度（已扣除悬挂标点） */
  stretchedLineWidth: number;
  /** 行首悬挂出边界的宽度（px），无悬挂时省略 */
  hangStart?: number;
  /** 行末悬挂出边界的宽度（px），无悬挂时省略 */
  hangEnd?: number;
  /** 交由外层 text-align: justify（或早断行内联 span）均摊的单空格余量（px） */
  extraWordSpacing: number;
  /** 等效词距倍率：(spaceWidth + extraWordSpacing) / spaceWidth */
  spaceRatio: number;
  isLastLine: boolean;
}

export interface JustifyOptions {
  /**
   * 渲染模式：默认 'c-dom'（双层零选区污染），可选 'single-dom'（单层轻量）。
   * 带 `line-clamp` 的元素始终按 'single-dom' 渲染：WebKit 只要截断内容里有定位元素就会误加省略号，
   * 而 C-DOM 双层叠放离不开定位。单层模式复制时同样剔除 U+0640。
   */
  mode?: 'c-dom' | 'single-dom';
  /**
   * 单个词借延展符最多加宽多少，以 em（该词字号）计，默认 1.25（舒展风格下默认 2）。各字体的 U+0640 宽度相差
   * 近 4 倍（约 0.08em～0.29em），按宽度限制才能让不同字体拉伸幅度一致；惩罚同样按加宽的
   * 宽度计算，逐级递增，深度拉伸只在窄栏别无他法时才出现。
   */
  maxKashidaWidth?: number;
  /**
   * 单个词最多插入的 U+0640 个数（硬上限）。测宽须一次批量完成，候选串要在测宽前生成，这个
   * 上限决定生成多少档；实际可用档位再由 maxKashidaWidth 按实测宽度截断。默认按 maxKashidaWidth
   * 推算，保证延展符最窄的字体（约 0.076em）也能拉满：1.25em 为 16，2em 为 26，最多 40。
   */
  maxTatweelsPerWord?: number;
  /**
   * 拉伸风格，默认 'compact'（紧凑）：每行尽量多放词，kashida 只补齐塞满后剩下的少量空隙。
   * 'expansive'（舒展）：每行有意少放一点词，给 kashida 留出约行宽 13% 的空间，段落里
   * kashida 更多、更长，接近传统书籍的舒展排法；代价是段落通常多出几行。单词拉伸上限
   * maxKashidaWidth 在此模式下默认为 2em。空格始终不压缩到自然宽度以下。
   */
  stretchStyle?: 'compact' | 'expansive';
  /**
   * 标点悬挂，默认开启：两端对齐行末的句读（، . ؛ : 等）与闭引号、闭括号，以及行首的开引号、
   * 开括号，伸出版心边界，让文字的视觉边缘对齐；每行每侧至多悬挂一个标点（两个相连时只悬挂最外侧的那个）。可悬挂的距离以元素到最近的裁剪边界（overflow
   * 不为 visible 的祖先、`contain: paint`、视口）之间的余量为限，余量不足时只悬挂一部分或不悬挂，
   * 标点不会被裁掉，也不会撑出滚动条。设为 false 关闭。
   */
  hangingPunctuation?: boolean;
  /** 词间空格允许的温和伸展上限倍率，超出后陡增惩罚，默认 1.22 */
  maxGentleSpaceRatio?: number;
  /** 是否自动挂载 ResizeObserver 响应容器宽度变化，默认 true */
  observeResize?: boolean;
  /**
   * 惰性排版，默认 false。开启后只有视口上下各一屏范围内的段落会被测量和排版，
   * 其余段落保持原样，滚动接近时再排；离屏段落在改宽或字体加载后也只标记过期，
   * 回到视口附近时才重排。滚动容器内的段落以浏览器视口为准判断远近。
   */
  lazy?: boolean;
  /** 每次完成排版渲染后的可选回调（包含字体异步加载触发的自动重排） */
  onLayout?: (lines: LineLayout[]) => void;
  /**
   * v2：由开发者显式传入的 OpenType 变体特性标签（如 'jalt'），或按优先级排列的列表
   * （如 ['jalt', 'cswh', 'swsh']）。对每个阿语词依次试用各标签（整词启用，变体出现在
   * 词中或词尾均可），取第一个实测增宽超过 1.5px 的作为该词的变体档位；不增宽或变窄的
   * 花饰一律丢弃。容器 CSS 已显式关闭（如 `"jalt" 0`）的标签对该词不予试用。
   * 引擎不做黑盒特性猜测：只试用这里列出的标签；未指定时仅使用 U+0640 延展符。
   */
  alternateFeatures?: string | string[];
  /**
   * v2：单行内允许激活变体特性的最大次数（建议 1~2），默认 1。行末一词享有优先权：
   * 只要它的变体档位还放得下，行内其他词就不能占用该配额。
   */
  maxAlternatesPerLine?: number;
}

export interface JustifyController {
  /** 基于当前容器宽度同步重新执行纯算术 layout 与 DOM 同步（惰性段落会立即完成首次排版） */
  relayout: () => void;
  /** 字体、字号或 CSS font-feature-settings 变更后重新采样测量 */
  reprepare: () => void;
  /**
   * 合并新选项并同步重排（惰性段落若远离视口，则推迟到进入视口时）。`mode`可切换；
   * `lazy`与`observeResize`以创建时为准。段落内容变化时应`destroy()`后重新`justify()`。
   * 有此方法后，`justify`可直接用作Svelte Action：`<p use:justify={options}>`。
   */
  update: (options?: JustifyOptions) => void;
  /** 获取最近一次计算的排版行数据（用于诊断与指标展示） */
  getLastLayout: () => LineLayout[];
  /** 获取当前缓存的预测量段落数据 */
  getPrepared: () => PreparedParagraph;
  /** 断开监听并完整还原原始段落 DOM */
  destroy: () => void;
}
