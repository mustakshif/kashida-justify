# kashida-justify

零运行时依赖的Web端阿拉伯语Kashida（Tatweel）全局两端对齐引擎。

现代浏览器全部缺席原生`text-justify: kashida`，对阿拉伯语开启`text-align: justify`时只会粗暴拉大词间空格，在版面中撕开刺眼的白色裂谷。`kashida-justify`结合`@chenglou/pretext`的预测量缓存思想与`aidenybai/fast-justify`的Knuth-Plass段落动态规划算法，将弹性从词间空格移入符合Naskh书法优先级的词内连笔槽位，并通过`C-DOM`双层内联对齐架构实现**选区零`U+0640`污染、页内搜索全平台兼容、屏幕阅读器连续自然朗读**。

## 核心特性

- **正统Naskh槽位规则**：自动识别双连与右连字母簇、吸附组合音标（Tashkeel）、严守`لا`强制连字禁区与词内优先级矩阵。
- **双通道零回流预测量**：常规字体走离屏Canvas极速测宽；开启`font-feature-settings`等OpenType特性时自动切入`contain`隔离DOM沙盒单次批量标定，内置单调递增守卫保护花饰字形。
- **词内弹性Knuth-Plass求解**：整段全局优化换行点与延伸分配，热路径纯算术查表（`<0.3ms`/段），丝滑响应容器拖拽缩放。
- **C-DOM无损交互体验**：底层`aria-hidden`视觉`<p>`负责原生光栅化与行内富文本样式继承，顶层`color: transparent`纯净原文`<p>`通过纯内联`margin-inline-end`精准对齐词框——鼠标复制、右键搜词、系统取词、跨浏览器`Ctrl+F`与VoiceOver朗读全程零污染、零硬换行停顿。

## 规划API

```ts
import { justify } from 'kashida-justify';

const controller = justify(document.querySelector('p.arabic-article')!, {
  mode: 'c-dom',           // 默认双层零污染模式，可选 'single-dom'
  maxTatweelsPerWord: 3,
  maxGentleSpaceRatio: 1.22,
});

// 卸载并还原原始 DOM
// controller.destroy();
```

详细架构设计与分阶段实施路线见[PLAN.md](./PLAN.md)。
