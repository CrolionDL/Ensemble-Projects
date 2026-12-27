# Ensemble Projects

Every project, in concert.

Ensemble Projects is an Obsidian plugin for running one overall project made up of several sub-projects, all kept as plain Markdown notes. It is made for the person who has to know how every part is doing, whether the whole is on plan, and what to report each week.

> The plugin writes to your project and task notes. Try it in a test vault first and back up notes that matter. It is designed for the desktop app only.

[Install](#install) | [Getting started](#getting-started) | [Documentation](#documentation) | [Changelog](CHANGELOG.md)

## Features

**Know where things stand**

- An overview of actual and expected progress, deviation and state (on track, at risk, delayed) for every project, with the reason.
- Baselines keep the dates a plan was agreed on, so rescheduling never hides a delay. Setting a new one takes a reason, and earlier ones stay.
- Progress adds up by weight, by duration or as a plain average. Share a parent's progress out between its sub-projects by dragging on a bar.
- Progress is kept by hand or follows the dates, for each task, project or everywhere.

**Plan and work in the view that fits**

- Table, timeline, board, calendar and four quadrants, as tabs beside the project's name.
- Subtasks, milestones, custom fields, and dependencies drawn by dragging from one bar to another, with optional automatic scheduling.
- Bring other projects into a view, then filter, sort and group them together.
- Hand a task down to sub-projects and see how far they are together.
- A work calendar with the public holidays of mainland China for 2025 to 2027, which you can change day by day, and the working days left until a due date.

**Review and report each week**

- One page to update progress, status and dates across all sub-projects, with a list of the changes before they are saved.
- Weekly snapshots, and a heatmap of the deviation by week. Changing the rules later leaves past weeks as they were.
- Reports as PDF or a single HTML file that write their own summary. Only tasks and milestones marked "Open to others" are named; descriptions and notes never go in.
- A bell gathers the tasks that are late, due soon or to be checked.

Baselines, snapshots and reports are kept in the project's folder (`_baselines`, `_snapshots`, `_reports`). Baselines and snapshots are Markdown notes that stay readable without the plugin.

The interface is available in English and Simplified Chinese. Other languages come from dotpm, with newer text in English.

## Install

Needs Obsidian 1.13.0 or newer.

**With BRAT**

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Obsidian's community plugins.
2. In BRAT, choose **Add beta plugin** and enter `CrolionDL/Ensemble-Projects`.
3. Enable Ensemble Projects under **Settings > Community plugins**.

**By hand**

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/CrolionDL/Ensemble-Projects/releases/latest) into `<vault>/.obsidian/plugins/ensemble-projects/`, reload Obsidian and enable the plugin.

Do not enable it together with dotpm. Both use the same kind of notes (`pm-project`, `pm-task`), and their styles affect each other.

## Getting started

1. Create the overall project, then its sub-projects with the overall project as their parent.
2. Add tasks and milestones with start and due dates.
3. Once the plan is agreed on, set a baseline from the project's overview.
4. Each week, update progress on the weekly update page, save a snapshot and export a report.

## Documentation

- [Local API and MCP](docs/api.md): let other programs on the same computer read and write projects. Off by default.
- [Using with TaskNotes](docs/tasknotes.md)
- [Contributing](CONTRIBUTING.md): setup, layout of the code and pull requests

## Credits and license

Ensemble Projects is based on [dotpm](https://github.com/dotpm/obsidian-pm) at commit `67a64d7` and is not affiliated with it. The original [README](docs/upstream/README.md) and [changelog](docs/upstream/CHANGELOG.md) are kept for reference.

[MIT](LICENSE), with the original author's copyright notice.
