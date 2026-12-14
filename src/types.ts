/**
 * 单个词向排版求解器暴露的离散伸展候选项。
 * 解耦具体延伸手段（v1 U+0640 延展符 / v2 显式 OpenType 词尾特性），
 * 使 Knuth-Plass 求解器与 C-DOM 交互层无需感知底层字形机制。
 */
export interface StretchOption {
  /** 相比原词基准宽度 baseWidth 的实测净增像素宽度（严格 > 0） */
  deltaWidth: number;
  /** 启用该档位的美学惩罚分（数值越小越优先） */
  penalty: number;
  /** 可选的行级配额组（例如 v2 词尾舒展变体限额 'terminal'） */
  quotaGroup?: string;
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
  /** 该行在 word-spacing: 0 下应用延伸档位后的总像素宽度 */
  stretchedLineWidth: number;
  /** 交由外层 text-align: justify（或早断行内联 span）均摊的单空格余量（px） */
  extraWordSpacing: number;
  /** 等效词距倍率：(spaceWidth + extraWordSpacing) / spaceWidth */
  spaceRatio: number;
  isLastLine: boolean;
}

export interface JustifyOptions {
  /** 渲染模式：默认 'c-dom'（双层零选区污染），可选 'single-dom'（单层轻量） */
  mode?: 'c-dom' | 'single-dom';
  /** 单个词允许插入的最大 U+0640 数量，默认 3 */
  maxTatweelsPerWord?: number;
  /** 词间空格允许的温和伸展上限倍率，超出后陡增惩罚，默认 1.22 */
  maxGentleSpaceRatio?: number;
  /** 是否自动挂载 ResizeObserver 响应容器宽度变化，默认 true */
  observeResize?: boolean;
  /** 每次完成排版渲染后的可选回调（包含字体异步加载触发的自动重排） */
  onLayout?: (lines: LineLayout[]) => void;
  /**
   * v2 预留：由开发者显式传入用于行内补白的词尾 OpenType 特性标签（如 'jalt' | 'cswh' | 'ss04'）。
   * 引擎不做黑盒特性猜测；未指定时仅使用 U+0640 延展符。
   */
  terminalFeature?: string;
  /** v2 预留：单行内允许激活 terminalFeature 的最大次数，默认 1 */
  maxTerminalPerLine?: number;
}

export interface JustifyController {
  /** 基于当前容器宽度重新执行纯算术 layout 与 DOM 同步 */
  relayout: () => void;
  /** 字体、字号或 CSS font-feature-settings 变更后重新采样测量 */
  reprepare: () => void;
  /** 获取最近一次计算的排版行数据（用于诊断与指标展示） */
  getLastLayout: () => LineLayout[];
  /** 获取当前缓存的预测量段落数据 */
  getPrepared: () => PreparedParagraph;
  /** 断开监听并完整还原原始段落 DOM */
  destroy: () => void;
}
