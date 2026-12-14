# AGENTS.md — kashida-justify 研发守则

本项目为Web端零运行时依赖的阿拉伯语Kashida全局两端对齐库。完整技术规范、接口定义与5阶段实施路线以[PLAN.md](./PLAN.md)为准；动工或修改任何模块前先通读`PLAN.md`。

## 1. 不可违背的工程不变量

1. **禁止破坏阿语连写**：不得设置非零`letter-spacing`或`font-variant-ligatures: none`；不得拆散`لا`（`ل`后接`ا/أ/إ/آ/ٱ`）；不得在词尾字母之后追加`U+0640`；带音标文本必须把`U+0640`插在前置字母的所有组合音标（`U+064B`~`U+065F`、`U+0670`）之后。
2. **禁止逐行块级包装**：不得为每一行生成块级`<div>`或`<br>`。视觉层与交互层均保持单`<p style="text-align: justify">`自然软折行；仅在罕见早断行处退化为`display: inline`的`<span style="word-spacing: ...">`。
3. **软折行宽度红线**：`knuth-plass.ts`输出的任何非末行，其在`word-spacing: 0`下的拉伸后总宽度必须满足`stretchedLineWidth <= targetWidth - 0.5`，不得依赖负`word-spacing`压缩。
4. **双通道测宽与零主文档回流**：2D Canvas `measureText`不支持`font-feature-settings`与自定义`font-variation-settings`。一旦容器启用非`normal`特性，必须切入带`contain: layout style paint`的隔离沙盒执行**单次批量挂载+单次批量读取**，并施加单调递增守卫（`w[1] <= w[0] + 1px`时置空该词档位，防止`U+0640`破坏已启用的上下文花饰）。
5. **C-DOM纯内联对齐**：顶层透明交互层（`color: transparent`）仅使用纯内联`<span style="margin-inline-end: ${deltaWidth}px">`对齐词宽，不得使用`display: inline-block`或`position: absolute`。
6. **风格与算法解耦**：不得在库内盲猜或擅自开启`swsh`/`cswh`/`ssXX`，不得引入`JSTF`表解析器，不得把`wdth`字宽轴当作Kashida拉伸。所有词级弹性统一通过`StretchOption`接口注入。

## 2. 开发与测试命令

- 安装依赖：`pnpm install`
- 启动交互调试台：`pnpm dev`
- 运行单元测试：`pnpm test`
- 运行浏览器端到端对齐测试：`pnpm test:browser`（本地默认Chromium与WebKit；Playwright的Firefox在macOS 27上无法启动，CI中始终运行，本地可用`PW_FIREFOX=1`开启）
- 类型检查与构建：`pnpm build`（ESM/CJS包入口`index`、`auto`、`element`，以及CDN用IIFE包`kashida-justify.global.js`、`auto.global.js`）
- 发包体检：`pnpm check:package`（`publint`与`attw`，需先构建）

## 3. 推进纪律

严格按`PLAN.md`第6节的Phase 1 → Phase 5顺序推进，每完成一个Phase必须跑通对应的验收门禁测试后再进入下一阶段。
