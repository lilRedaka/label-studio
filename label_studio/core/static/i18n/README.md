# Label Studio 非侵入式中文国际化（i18n）方案

本目录提供一套**零侵入、上游合并友好**的运行时国际化方案，用于在尽量不修改原项目代码的前提下，为 Label Studio 完整界面（含 React SPA、Data Manager、标注编辑器、设置页、登录/注册与错误页）提供简体中文（`zh-CN`）与英文（`en`）实时切换能力。

## 为什么采用非侵入式运行时方案？

Label Studio 当前上游仓库（`develop`）前端包含约 1,800+ 个 JSX/TSX/JS/TS 源文件且**完全没有内置 i18n 框架**，后端虽残留 `USE_I18N = False` 配置但无任何翻译文件。如果直接对上千个组件文件进行侵入式 `t(...)` 改造，每次合并上游更新（`git merge origin/develop`）都会产生大量冲突。

本方案的侵入面被压缩到极限：
- **原仓库仅改动 2 个模板文件、各增加 1 行**：
  - `label_studio/templates/base.html`：`{% include 'i18n/inject.html' %}`
  - `label_studio/templates/simple.html`：`{% include 'i18n/inject.html' %}`
- **0 改动** `web/` 下所有前端源码、打包配置与依赖锁文件。
- **0 改动** Django 业务逻辑、模型、视图与表单。
- **自动兼容部署流程**：所有新增资源均位于 `label_studio/core/static/i18n/` 与 `label_studio/templates/i18n/`，`manage.py collectstatic`、本地开发及 `Dockerfile` 构建均自动生效，无需前端重新编译。

## 目录结构

```text
label_studio/
├── templates/
│   └── i18n/
│       └── inject.html              # 统一加载样式、词典与运行时（兼容 CSP nonce）
└── core/static/i18n/
    ├── i18n.css                     # 语言切换按钮样式（自动适配亮/暗主题）
    ├── i18n-runtime.js              # 非侵入式运行时翻译引擎 + 语言切换按钮
    ├── locales/
    │   ├── zh-CN.common.js          # 导航、首页、组织、账户、认证与通用交互
    │   ├── zh-CN.project.js         # 创建项目、导入导出、标注配置、模板与项目设置
    │   ├── zh-CN.datamanager.js     # 数据管理器列头、筛选、批量操作与空状态
    │   ├── zh-CN.editor.js          # 标注编辑器面板、工具栏、设置与全部快捷键
    │   └── zh-CN.patterns.js        # 动态插值文案（任务数、分页、相对时间、危险确认等）
    └── README.md
scripts/
├── extract_i18n_strings.py          # 合并上游后扫描新增未翻译文案的工具
└── test_i18n.mjs                    # 自动化验证脚本（翻译、动态更新、数据保护与切换）
```

## 使用方式

- **界面切换**：顶部导航栏右侧（登录/错误页为右上角）提供 `中文` / `EN` 按钮，点击即可**无刷新实时切换**，选择会持久化在 `localStorage["ls-i18n-lang"]`。
- **URL 参数指定**：访问任意页面时附加 `?lang=zh-CN` 或 `?lang=en`。
- **全局配置（可选）**：在脚本加载前设置 `window.LS_I18N_CONFIG = { defaultLang: "zh-CN", showSwitcher: true }`。
- **运行时扩展词条**：
  ```js
  window.LabelStudioI18n.registerDictionary("zh-CN", {
    "Custom UI Label": "自定义界面标签",
  });
  window.LabelStudioI18n.refresh();
  ```

## 数据安全保护机制（防误翻译用户数据）

作为数据标注工具，**绝不能修改用户的待标注数据或破坏 NER 字符偏移量**。运行时引擎内置严格白/黑名单保护：
1. **React 18 安全**：仅原地更新 `Text.nodeValue`，不包裹或替换 DOM 节点，避免 React 协调异常。
2. **标注画布完全隔离**：自动跳过 `.lsf-main-view__annotation`、`.lsf-object`、`.htx-richtext`、`.lsf-paragraphs`、`.lsf-chat`、用户评论及大纲中的引用片段，确保 NER 偏移、原始待标注文本和用户自定义标签名不受任何影响。
3. **代码与输入保护**：跳过 `<code>`、`<pre>`、`<kbd>`、`<textarea>`、`.cm-editor`（CodeMirror XML 标注配置编辑器）、`[contenteditable]`、`[data-testid="table-row"]`（数据管理器任务行数据）、项目卡片标题/描述与上传文件名。
4. **表单提交值保护**：`<option value="...">` 等表单值属性保持英文原值，仅翻译展示文本；危险操作确认框保留英文确认词（如 `"delete"`）以免阻断操作。
5. **自定义跳过标记**：任意元素添加 `data-i18n-ignore`、`translate="no"` 或 `.notranslate` 即可跳过翻译。

## 后续合并上游（`git merge`）后的维护流程

1. 正常执行 `git fetch origin && git merge origin/develop`（几乎不会出现冲突；若 `base.html`/`simple.html` 末尾有冲突，保留 `{% include 'i18n/inject.html' %}` 即可）。
2. 运行扫描脚本检查上游新增的未翻译 UI 文案：
   ```bash
   python scripts/extract_i18n_strings.py
   ```
3. 将需要补充的新词条添加到对应 `label_studio/core/static/i18n/locales/zh-CN.*.js` 文件中。
4. 运行测试脚本验证词典与引擎正常：
   ```bash
   node scripts/test_i18n.mjs
   ```
