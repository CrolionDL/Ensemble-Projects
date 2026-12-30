# Changelog

All notable changes to Ensemble Projects are documented in this file.

Ensemble Projects starts from dotpm at commit `67a64d7` (after 2.6.0). Earlier history is in [dotpm's changelog](docs/upstream/CHANGELOG.md).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.15.0] - 2026-12-30

### Added

- In a sub-project, the table, calendar and timeline can show the parent project's milestones too. The milestones button sets this project's and the parent's separately: show, dividers or hide. The parent's stay out until you ask for them. They have a color of their own, open from where they are, and are neither counted nor selected with the sub-project's tasks. The settings have the default for each view.
- The calendar and the timeline can show milestones as dividers, a line at the end of their day with their name at the top. Exported timelines show this project's too.

### Changed

- A divider keeps its color once it is overdue, so that both kinds stay apart; the date still turns red. On the timeline, the line and name of a milestone have that color as well, no longer that of its status; so do the diamonds while the parent's are shown.

## [0.14.0] - 2026-12-29

### Added

- Tasks handed down to sub-projects follow their source. Changing its name, description, type, priority or dates changes them too, level by level, wherever the change is made in the plugin. What a sub-project changed itself is kept, and you are told; finished tasks only take the name. Status, progress and assignees stay with the sub-project. "Tasks handed down follow their source" in the settings turns it off.
- Every view can leave milestones out, and remembers it. Their subtasks stay. Progress, the overview and reports are not affected.
- The table can show milestones as dividers between the tasks due by them and those due later, while it is sorted by due date and grouped by project or not at all. Exported tables show them too. The settings have the default for each view.

### Changed

- Taking a subtask off in the task editor asks what is meant: move it to the top level and keep its note, or delete it. Either happens when you save, and can be undone until then. A subtask missing from the list alone never deletes a note.
- In a narrow pane or with larger text, the weekly update moves "Review and save" to a line of its own, with its label and the number of unsaved changes always in full.

### Fixed

- Subtasks and attachments are no longer deleted over changes made after you agreed to it. The whole subtree is looked at again before anything is removed; where it changed or can't be read, you are asked, and the files stay.
- A change made in another window a moment earlier is no longer overwritten. The note itself is read before writing, not what Obsidian last indexed.
- A task moved below another one in another window stays there when it is edited in the first.
- Confirming a baseline compares it with the notes as they are now, so dates changed moments before are listed first.
- After duplicate task IDs are settled, an editor that was open before no longer brings the clash back or writes to the other note.
- Renaming a task and adding a subtask in one go keeps every link, with "Automatically update internal links" on or off.
- A report on an earlier week keeps its figures after a sub-project moved elsewhere, and names it as it is called today. Projects that were deleted, can't be read or share an ID are listed without a name, never by an old one.
- The weekly deviation shows as many weeks as fit with dates and figures in full, down to one, whatever the text size.

## [0.13.2] - 2026-12-28

### Added

- The overview says beside a project's state how many of its sub-projects are delayed or need attention. A click lists them with their tasks, assignees and due dates; "Show all" goes back to where you were. The page of all projects has the same counts.
- The figures for overdue and due soon open the tasks they count, and "Show all" opens the rest of what needs attention in place.
- The weekly update can show only the tasks to check, the changed ones or those with conflicts.
- Tasks are renamed in the table with F2, with the pencil beside a name or from the right-click menu. Escape puts the name back.
- "Settle duplicate task IDs" lists notes of one project that share a task ID, such as after a note was copied by hand. You pick the one that keeps it; until then those tasks can't be changed.
- The report shows the whole page the reader will get before it is exported.

### Changed

- Deleting tasks asks first wherever it starts, naming what goes along: subtasks, attachments, and selected tasks the filters hide. A key no longer deletes a row that isn't shown.
- When a task was changed elsewhere while its editor was open, both changes are kept. Where they touch the same field, you choose.
- Changes in bulk go by each task's own project. Where some tasks can't take a value, or a start date has to move along, a summary comes first.
- A due date before the start takes the start along in the table and the weekly update too, as it did in the calendar.
- On a board over several projects, a column a card's project doesn't have says so and doesn't take it. Columns without cards are narrower.
- "Export view as HTML" is now "Export internal copy". It says how many tasks it holds, hidden ones included, and never replaces an earlier file.
- Search and filters of the page of all projects sit right over its list. While they are on, the other figures are marked as being about all projects.
- The next milestone is the first from today on, with overdue ones counted beside it. Cancelled milestones no longer count as delivered.
- The weekly deviation shows only whole weeks, as many as fit, with buttons to go back. The baseline and the link to reset it stand together.
- The task list of the timeline takes less of a narrow page until you drag it.
- Installing is limited to the desktop app, which is all the plugin has been made for.

### Fixed

- Saving a task could bring back values that had just been changed in its note, including "Open to others" after it was taken back.
- Renaming a task that was handed down, or that others wait for, could lose those links.
- A report could be exported before a tick was saved, or name a milestone by its old title. A report made again from an old snapshot changed with today's tasks; snapshots now keep what a report needs.
- A baseline could record dates that changed after they were shown. It now stops and shows what changed.
- A status from another project could be written to a task, which then never counted as finished.
- A task listed under two parents, or under itself, could appear twice or disappear.
- The save button of the weekly update was cut off on a narrow page.

## [0.13.1] - 2026-12-27

The first release since 0.1.1. It gathers everything made in 0.2.0 to 0.13.1, which were not published on their own.

### Added

**Views**

- A calendar of the tasks in a project and its sub-projects, by week, by month or with several months on one page. Drag a task to another day to set its due date, or click a day to add a task due then. Open tasks without a date wait at the side to be dragged in. Swipe or scroll to move on.
- The four quadrants sort open tasks by importance, which their priority decides, and by urgency, which their due date does. Drag a card up or down to change its priority.
- "Add projects" shows the tasks of other projects beside a project's own in the table, timeline, board, calendar and four quadrants. The page of all projects has the same views.
- The timeline sorts by several fields, groups by any field and rules off its days, weeks or months. A task whose bar is out of view has an arrow in its row that goes to it.
- Click a sub-project's name at the top of its page to go to another one under the same parent.

**Tasks and projects**

- A task can be handed down to sub-projects. Each gets a task of its own, given to the project's owners, or to its members while it names none. The task it came from shows how far they are together, and no work counts twice. Later changes are passed on when you ask for it, after a look at what would change.
- A project can name its owners, apart from its members, and have a start and a due date of its own. Work running past the due date is pointed out; no task is moved.
- Progress can follow the dates: an open task then grows evenly from its start to its due date, and only its status finishes it. By hand stays the default. Figures that go by dates are marked.
- Progress kept by hand can ask to be looked at again after a number of days you set. Nothing asks until you do.
- A subtask's due date, priority, assignees and way of keeping progress can be set right where it is added.
- A template for a task's page, edited on a picture of that page: which fields and sections it shows, and where. A project can have one of its own, which its sub-projects follow.

**Dates and reminders**

- A work calendar of the whole year. It knows the public holidays of mainland China and the weekend days worked in exchange for 2025 to 2027, without going online. Press or drag over days to change them; what you set goes first.
- The working days left until a due date, or how many it is over. Settings say whether today and the due date count. Progress, deviation and scheduling still go by calendar days.
- The timeline and the calendar can leave out weekends and holidays.
- A bell gathers the tasks that are late, due soon or to be checked. It opens by itself once a day and replaces the notices at startup.

**Reports**

- Reports write their own summary: overall progress and how far it moved since the last snapshot, how that compares with the plan, which sub-projects are behind, and how many tasks were finished, ran late or were rescheduled. Snapshots now keep the due dates of open tasks for this, so rescheduled tasks show from the second new snapshot on.

### Changed

- A project's views stand as tabs beside its name, the overview among them, and the top of a page takes two rows. "Default view" is one setting and can be the overview.
- The home page has one table of projects instead of two that said much the same. Columns can be added and their widths dragged.
- Deviations are written with a sign and in %: −8% is behind plan, +8% ahead, 0% on it. A dash means there is no baseline to compare with.
- Setting a baseline shows what it will hold and how far the plan has moved since the one before. It can be set anew from the project overview and a project's menu. Earlier ones open in a window with their dates.
- A saved week says in plain words what counts as on track, at risk and delayed.
- The settings are split into tabs, with one for all the defaults.
- "Filter" opens one panel under its button instead of a row below the tools.
- The fold button folds one level at a time, the innermost first, and then opens everything.
- People show as pills in their own color, with full names where there is room and initials where there isn't. In the table, a project's row shows its owners.
- Repeating has a section of its own on a task's page, with the days that come next. It keeps the rule only; finishing a task does not add the next one.
- Every date is set in the same picker, and lists, menus and tooltips all follow the theme.
- Lists of fields keep hidden ones in their place, faded.
- The table's column of "…" buttons is gone. A right-click on a row opens the same menu.
- The timeline's line for today runs down the middle of the day, and bars stay inside the lines of their days.
- In Chinese, the top priority is called "最高" rather than "紧急", which the quadrants use for tasks due soon. Names you have already saved stay.

### Fixed

- A subtask typed into the task editor is saved with the task even when Enter wasn't pressed. Picking an input method's suggestion with Enter no longer submits a field half typed.
- Escape in a list or picker opened from the task window closes that alone, not the window with it.
- Pressing a button again closes the panel it opened.
- The due date in the task editor is shown whole in narrow windows and at large scales.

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
