# Changelog

All notable changes to Ensemble Projects are documented in this file.

Ensemble Projects starts from dotpm at commit `67a64d7` (after 2.6.0). Earlier history is in [CHANGELOG-dotpm.md](CHANGELOG-dotpm.md).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
