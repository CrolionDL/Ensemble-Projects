# Ensemble Projects

Every project, in concert.

Ensemble Projects 是一个 Obsidian 插件，用普通 Markdown 笔记管理一个总项目和它的多个子项目，适合由一个人汇总多个子项目进展的总项目经理。

> 当前版本 0.1.1。插件会改写项目和任务笔记，第一次使用请先在测试库中试用，并备份重要笔记。只针对桌面端设计。

## 功能

- **整体进展**：首页和项目概览显示实际进度、应完成进度、偏差和状态（正常、关注、延期），并说明原因。
- **基线**：保存计划定稿时的日期，之后改期不会掩盖延误。重定基线要填写原因，旧版保留。
- **加权进度**：按权重、工期或平均汇总。子项目占比在父项目的占比条上拖动设置。
- **每周更新**：在一页里修改所有子项目的进度、状态和日期，保存前列出改动。
- **每周快照和热力图**：确认后保存当周进展，之后调整阈值或权重不影响历史；首页按周显示各项目的偏差。
- **对外报告**：导出 PDF 或单文件 HTML。只列出标记为“可对外”的任务和里程碑，不含描述和备注。
- **规则继承**：进度规则、状态阈值等可以按全局、项目、任务逐级设置。
- **时间线、表格和看板**：按项目分组折叠，支持子任务、拖动连线建立依赖、自动排期、里程碑和自定义字段。

基线、快照和报告都存在项目文件夹里（`_baselines`、`_snapshots`、`_reports`），停用插件后仍可阅读。

界面提供简体中文和英文；其他语言沿用 dotpm 的翻译，新增内容显示为英文。

## 安装

需要 Obsidian 1.13.0 或更高版本。

### 用 BRAT 安装

1. 在 Obsidian 的社区插件中安装并启用 [BRAT](https://github.com/TfTHacker/obsidian42-brat)。
2. 在 BRAT 中添加插件，仓库填写 `CrolionDL/Ensemble-Projects`。
3. 在“第三方插件”中启用 Ensemble Projects。

### 手动安装

从 [Releases](https://github.com/CrolionDL/Ensemble-Projects/releases) 下载 `main.js`、`manifest.json` 和 `styles.css`，放到库的 `.obsidian/plugins/ensemble-projects/` 文件夹，再启用插件。

## 注意

不要与 dotpm 同时启用。两者识别同一种任务笔记（`pm-project`、`pm-task`），样式也会互相影响。

## 开发

需要 Node 24 和 pnpm 11。

```sh
pnpm install
VAULT_PATH="/path/to/test/vault" pnpm dev
```

第一次需要把 `manifest.json` 复制到测试库的 `.obsidian/plugins/ensemble-projects/`。

`DEMO_VAULT="/path/to/test/vault" pnpm demo` 会写入一套虚构的示例项目，不会覆盖已有笔记。

提交前运行 `pnpm check` 和 `pnpm test`。更多说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 来源与许可

本项目基于 [dotpm](https://github.com/dotpm/obsidian-pm) 的提交 `67a64d7` 修改而来，采用 MIT 许可，保留原作者的版权声明，见 [LICENSE](LICENSE)。本项目与 dotpm 官方无关。原版说明见 [docs/dotpm-README.md](docs/dotpm-README.md)。
