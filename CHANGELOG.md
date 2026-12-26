# Changelog

All notable changes to Ensemble Projects are documented in this file.

Ensemble Projects starts from dotpm at commit `67a64d7` (after 2.6.0). Earlier history is in [CHANGELOG-dotpm.md](CHANGELOG-dotpm.md).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-26

### Added

- A setting, for all projects and for each, on whether a dependent task may start on the day the task before it ends.
- Right-click a task for its menu in the table, in the timeline (rows, bars and milestones) and in the list of tasks needing attention, not only on the board.
- A button in every page's header opens the plugin's settings.
- "Only this" next to each project in the project switcher.
- A saved week opens in a window of its own from the heatmap: figures against the week before, every project, the key milestones and the note, with the weeks before and after a step away.
- The table can be grouped by status, priority, assignee, tag, type or a custom field instead of by project, or not at all.
- A project's or group's heading in the table has a checkbox for all of its tasks.
- Milestones on the overview open with a click on their name or diamond.

### Changed

- Which projects a task view shows is chosen from a button of its own, left of the saved views. The project's name in the header leads to its overview, as do the names above it.
- Milestones in the table have their diamond before the name, ringed for key ones, instead of a badge after it.
- Tags have a column of their own in the table, and the arrow that folds a task or a project stands right before its name.
- Today stands out on the milestone chart: a line through all of it, labeled on top with the date, and a shade over the time behind it. Names keep clear of the line.
- Dependent tasks and milestones may now share a day with the task before them. They used to move to the next day. Dates already set stay as they are; turn "Dependent tasks can share a day" off for the earlier behavior.
- A new task is due today. A new subtask has no date of its own and shows the one it takes from its parent.
- The Sort button names the default sort too, and the sort panel says what decides between tasks that come out level.
- Milestones are solid diamonds everywhere and key ones have a ring as well, so that they stand out among tasks. In the list of tasks needing attention, tasks are small, faint dots.
- "Key milestone" is one of a task's types instead of a separate yes or no. Notes keep the same properties. The table and the board name key milestones too.
- Baseline notes open in the tab you are in. Hold Cmd or Ctrl for a new one.
- Task counts in the timeline's project headings line up on the right, next to the progress.
- Adding a task opens the editor at once, with the project as a field in it, instead of asking for the project first. It starts on the one the last task went to.
- The task editor lays its properties out in two even columns: what a task is and when on the left, with start above due, and how it stands on the right. Custom fields go two to a row, and long text and links take a whole one.
- Milestone names stand on both sides of the track, tied to their dots by lines that bend to make room.
- Every menu looks like the rest of the plugin, in the theme's colors, rather than like the system's. Deleting is in red.

### Fixed

- The table no longer shakes when scrolled to its end.
- Badges and tags no longer squeeze a task's name into a column of single characters.
- The task editor no longer scrolls sideways when a task has a weight, a progress step or a limit of its own.
- Names of milestones close to each other no longer overlap on the milestone card.
- Typing a four-digit year in a date field moves on to the month.

## [0.1.0] - 2026-12-26

### Added

- Reports for people outside the team, as PDF or a single HTML file: an overall summary, projects compared, key milestones, what was done and what is next, risks and what you need from them. Made from today's figures or a saved snapshot, each into a new file in the project's `_reports` folder. A task or milestone is named only once marked "Open to others", in its editor or the report dialog; descriptions and notes never go in. Projects judged by thresholds of their own get a footnote.
- Weekly snapshots. "Save snapshot" on the home page, the weekly update and as a command shows how every project stands and, once confirmed, keeps it as a note in the project's `_snapshots` folder: progress, state, expected finish, key milestones and the rules they were worked out by. Notes are only ever added, and read as plain tables without the plugin.
- A heat map of the deviation by week on the home page and project overviews, one row per project over the last 12 weeks. It comes from the snapshots alone, so changing thresholds or weights leaves past weeks as they were.
- One path across every page, task pages and the task editor included: home, parent projects, project, parent tasks, task. Each level opens with a click, and a button goes one level up.
- Task weights can be shared out on a bar: a project's tasks in its settings, a task's subtasks in its editor. Dragging or typing changes as few notes as it can.
- Dependencies in the timeline are made by dragging from the dot beside a bar onto another bar or milestone. The line shows whether it can be made and why not. Clicking one dot and then another still works.
- Milestones have link dots and arrows too, and clicking an arrow offers to remove it. Both steps can be undone, along with the dates a new dependency moved.
- A milestone shows how many of the tasks it depends on are done, how far they are together and which are still open: in its editor, on the milestone cards and in its timeline tooltip. This is for information; its status alone says whether it is done.

### Changed

- On desktop the plugin's pages have one header instead of two. Back, forward, the bookmark and More options sit in it.
- Dependency arrows in the timeline are solid and turn at right angles. Where one task starts as another ends, the arrow makes an S instead of dropping straight down.
- Depends on and Blocks always show in the task editor, and tasks can be added to Blocks there.
- Horizontal table lines separate top-level tasks only, so a task and its subtasks read as one block and the tree connectors no longer cross them.
- Tags in the table sit on their own line under the title they belong to. The subtask badge shows only where the parent isn't above the row.
- Long text and links in a table cell stop after two lines. Hover to read the rest.
- In a narrower window, sub-project progress rows stay on one line, with the figures named once at the top.
- The timeline groups tasks under their project when it shows several, sub-projects under their parent. Each heading has the task count, the progress and a bar over the project's dates, folds its tasks and remembers that. Rows no longer repeat the project. Exported timelines are grouped the same way.
- The table groups tasks the same way, in place of its Project column, and shares what is folded with the timeline. Sorting orders the tasks within each project. Exported tables follow.
- Milestone names in the timeline header move clear of the month and of each other. One with no room is left out; its row and tooltip still name it.

### Fixed

- A long text or link in a custom field no longer makes the task editor scroll sideways. It wraps instead.
- The name of a task in another project no longer runs past the edge of the dependency list.
- The buttons of a project overview move below the title in a narrow window instead of squeezing it.
- Rows with a delay no longer run past the edge in a narrow pane at a large interface size.

## [0.1.0-beta.1] - 2026-12-25

### Added

- Baselines keep the dates a plan was agreed on. Setting a new one takes a reason, and earlier ones stay.
- The project list and overview show actual against expected progress, how far apart they are and whether a project is on track, at risk or delayed, with the reason.
- The limits for at risk and delayed are set globally, per project and per task. Milestones can be marked as key.
- A weekly update page to change progress, status and dates across sub-projects, with a list of the changes before they are saved.
- Deleting a status or priority in use asks for a replacement first.
- Settings can be exported to a file and imported again. The local API's token is left out.

- Weighted progress: add up by weight, by duration or as a plain average, with a weight per task.
- Interface size, from 80% to 160%, in settings and as commands. The default is 120%. The settings tab keeps Obsidian's own size.
- Projects open in the tab you are in, with back and forward. Hold Cmd or Ctrl for a new tab.
- Pages fill the width they have, in cards and columns. The project list and overview show totals, tasks needing attention and milestones.
- Opening the tasks of a project with sub-projects shows theirs too.
- A parent project shares its progress out between its sub-projects on one bar with draggable boundaries.
- Progress steps or fixed levels, and a limit an unfinished task can't pass.
- These rules are set globally, per project and per task, and pass from a parent project to its sub-projects. Statuses and priorities now pass down the same way.
- Each status counts as not started, in progress, done or cancelled.

### Changed

- Project progress is weighted completion rather than finished tasks over all tasks. Cancelled tasks and milestones no longer count.
- A task with subtasks shows the progress added up from them.
- The plugin is now a separate plugin named Ensemble Projects, with its own id and views
