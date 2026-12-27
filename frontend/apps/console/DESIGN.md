# 交易中枢控制台设计规范

## 1. 适用范围和选型

2026-12-27 核对。沿用项目现有浅色主题，见[控制台体验约定](../../../docs/CONSOLE_UX.md)和[实际令牌](src/styles.css)。订单运营依靠紧凑表格比对金额和状态，中文说明需要稳定的字号层级，窄屏需要可折叠导航和局部滚动。三项需求由现有 React 组件和 CSS 变量覆盖，不引入第二套组件库或断点。下列数值均为项目约定。

## 2. 间距

[通用布局](src/styles.css)中，space-1 到 space-6 对应 4、8、12、16、20、24 px。关联控件用小间距，分区用大间距，卡片和工作区分别使用 panel-inset 和 workspace-inset。

## 3. 栅格与断点

[工作区布局](src/console-workspaces.css)中订单摘要默认六列，宽度不超过 1260 px 时三列，不超过 520 px 时两列。[通用布局](src/styles.css)在 1040 px 及以下将侧栏改为 182 px、面板内边距改为 14 px，800 px 及以下切换抽屉，600 px 及以下顶栏改为 52 px、工作区内边距改为 12 px。[登录页](src/features/auth/login.css)在 650 px 及以下切换单列。最小页面宽度为 320 px。

## 4. 对齐与层次

[基础样式](src/styles.css)使用 Manrope Variable、苹方、微软雅黑和系统无衬线字体，根字号 14 px、行高 1.5。页面标题、分区、正文、表格、说明和指标分别使用 font-size-title、section、body、table、caption 和 metric 对应令牌。金额靠右，编号可核对，表格在自身容器内横滚。键盘焦点使用 focus 色。

## 5. 留白与状态

[订单详情](src/features/orders/OrderDetailPage.tsx)先展示订单标识、状态与金额，再展示用户选中的业务分区。加载关联记录时保留摘要、导航和返回入口。加载中、空结果、无权访问和错误分别呈现。

## 6. 工程约束

新界面复用已登记的语义变量和公共组件。禁止在订单分区及复用行组件内直接写尺寸或内联样式。后台样式从 [consoleEntry](src/app/consoleEntry.ts) 加载，登录页和收银台不依赖它。旧样式中仍有固定像素值，按修改范围逐步迁移。

运行 `pnpm exec vitest run checks/designTokens.test.ts`。同一套检查随 `pnpm test` 执行，核对默认变量、工作区和登录样式引用及本批组件的 JSX 属性。它不覆盖运行时展开的属性与外部组件内部样式。令牌变化需人工审查并同步下表、响应式规则和渲染验收。

## 7. 默认令牌映射

来源为 [styles.css 的首个 :root](src/styles.css)，基线 a3f6b8b。断点覆盖见第 3 节。

|变量|默认值|
|---|---|
|--ink-950|#142723|
|--ink-800|#29413d|
|--ink-600|#526762|
|--ink-400|#5b706c|
|--line|#dbe4e1|
|--line-soft|#e9efed|
|--control-line|#bccdc8|
|--canvas|#f2f6f4|
|--paper|#fff|
|--surface|#f5f8f7|
|--accent|#006e5a|
|--accent-hover|#005747|
|--accent-soft|#dff5ec|
|--focus|#00816c|
|--navy|#0c3832|
|--panel-shadow|0 2px 5px #0c383206, 0 1px 2px #0c383204|
|--brand-gradient|linear-gradient(110deg, #092e2b, #0b5147 65%, #106253)|
|--red|#a1283a|
|--radius-sm|8px|
|--radius-md|15px|
|--font-size-title|clamp(24px, 2.12vw, 28px)|
|--font-size-section|16px|
|--font-size-body|14px|
|--font-size-table|13px|
|--font-size-caption|12px|
|--font-size-metric|clamp(23px, 2vw, 32px)|
|--space-1|4px|
|--space-2|8px|
|--space-3|12px|
|--space-4|16px|
|--space-5|20px|
|--space-6|24px|
|--control-height|38px|
|--topbar-height|64px|
|--panel-inset|18px|
|--workspace-inset|clamp(16px, 1.84vw, 32px)|
|--sidebar-width|clamp(202px, 15.6vw, 240px)|
