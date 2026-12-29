export {
  BaselineChangedError,
  BaselineReasonRequiredError,
  draftBaselines,
  draftSignature,
  setBaseline
} from './Baselines'
export type { BaselineDraft, BaselineOptions } from './Baselines'
export { applyCopyUpdate, copyUpdates, distributeTask, SHARED_FIELDS } from './Distribution'
export type { CopyUpdate, FollowReport } from './Distribution'
export { countedRefs, reportSnapshots, saveSnapshots, snapshotRoot, takeSnapshot, taskFacts } from './Snapshots'
export { archiveTask, collectArchivable, unarchiveTask, withoutBlockedDependents } from './ArchiveOps'
export type { ArchiveCandidate } from './ArchiveOps'
export { ProjectNameConflictError, ProjectStore, TaskFileNameConflictError } from './ProjectStore'
export { NotesChangedError } from './noteValues'
export type { DeletionScope, ImportNoteOptions, TaskSource } from './TaskSource'
export { ALL_PROJECTS, addedPaths, projectSetKey, rememberProjectSet, shownPaths } from './projectSets'
export { ProjectScope, resolveScopePaths, scopeKey } from './ProjectScope'
export type { ScopeSpec } from './ProjectScope'
export { VaultIndex } from './VaultIndex'
export type {
  BaselineRef,
  KeyMilestone,
  ProgressPart,
  PredecessorSummary,
  ProjectPlan,
  ProjectSpan,
  ProjectRef,
  ProjectRollup,
  SnapshotRef,
  ProjectTotals,
  TaskRef
} from './VaultIndex'
export {
  createPersonLink,
  createPersonNote,
  matchPersonNotes,
  personCandidates,
  personColor,
  personKey,
  personKeyer,
  personLink,
  personNotes,
  resolvePeople,
  resolvePerson
} from './people'
export type { PersonCandidate, PersonLinkState, PersonMatch, PersonRef } from './people'
export {
  ensureFolder,
  findIgnoringCase,
  folderOf,
  newProjectFolder,
  projectFilePath,
  projectFolderOf,
  projectReportFolder,
  projectPathForTaskPath,
  projectTaskFolder,
  TASK_FOLDER_NAME
} from './vaultFs'
