import type { App } from 'obsidian'
import { TFile, TFolder } from 'obsidian'
import {
  type Baseline,
  type BaselineTask,
  type ProgressContext,
  type Task,
  countedTasks,
  isKeyMilestone,
  makeId,
  parsePlainDate,
  sanitizeFileName,
  serializeBaseline,
  t,
  today
} from '@dotpm/core'
import type { TaskSource } from './TaskSource'
import type { BaselineRef, ProjectRef, VaultIndex } from './VaultIndex'
import { ensureFolder, findIgnoringCase, projectBaselineFolder } from './vaultFs'

export interface BaselineOptions {
  /** Required once any project it covers has a baseline. */
  reason?: string
  /** YYYY-MM-DD, by default today. */
  date?: string
  /** What was agreed to, by `draftSignature`. Set where someone was shown the dates first. */
  confirmed?: string
}

export class BaselineReasonRequiredError extends Error {
  constructor(title: string) {
    super(t('plan.reasonRequired', { title }))
    this.name = 'BaselineReasonRequiredError'
  }
}

/** The dates aren't those agreed to any more. Nothing was written. */
export class BaselineChangedError extends Error {
  constructor() {
    super(t('baseline.changedSince'))
    this.name = 'BaselineChangedError'
  }
}

/** Everything a baseline would record, for telling whether it is still what was shown. */
export const draftSignature = (drafts: BaselineDraft[]): string =>
  JSON.stringify(drafts.map(({ ref, version, tasks }) => [ref.id, version, tasks]))

/** Cancelled work is left out; anything added or revived later shows up as unbaselined. */
function baselineTasks(tasks: Task[], ctx: ProgressContext): BaselineTask[] {
  return countedTasks(tasks, ctx).flatMap((task) => [
    { id: task.id, title: task.title, type: task.type, start: task.start, due: task.due, key: isKeyMilestone(task) },
    ...baselineTasks(task.subtasks, ctx)
  ])
}

/** What a project's next baseline would hold, beside the one in force. */
export interface BaselineDraft {
  ref: ProjectRef
  current: BaselineRef | null
  version: number
  tasks: BaselineTask[]
}

/** The project and everything under it, as setting a baseline now would record them. Writes nothing. */
export async function draftBaselines(
  { app, index, store }: { app: App; index: VaultIndex; store: TaskSource },
  projectPath: string
): Promise<BaselineDraft[]> {
  const root = index.projectRef(projectPath)
  if (!root) throw new Error(t('plan.projectMissing', { path: projectPath }))
  const drafts: BaselineDraft[] = []
  for (const ref of [root, ...index.descendantRefs(root.path, index.isArchived(root.path))]) {
    // The live project, since the index trails a save by a moment.
    const project = await store.loadProjectByPath(ref.path)
    if (!project) throw new Error(t('plan.projectMissing', { path: ref.path }))
    // Kept for good, so it goes by the notes themselves and not by what was last heard of them.
    await store.catchUp(project, [...project.taskIndex.keys()])
    drafts.push({
      ref,
      current: index.currentBaseline(ref) ?? null,
      version: nextVersion(app, index, ref, projectBaselineFolder(app, ref.path)),
      tasks: baselineTasks(project.tasks, store.configFor(project))
    })
  }
  return drafts
}

const FILE_VERSION = / v(\d+) \d{4}-\d{2}-\d{2}\.md$/

/** Past every version the index knows and every file it may not have read yet. */
function nextVersion(app: App, index: VaultIndex, ref: ProjectRef, folder: string): number {
  const known = index.baselinesOf(ref).map((baseline) => baseline.version)
  const dir = app.vault.getAbstractFileByPath(folder)
  const files = dir instanceof TFolder ? dir.children : []
  for (const file of files) known.push(Number(FILE_VERSION.exec(file.name)?.[1] ?? 0))
  return Math.max(0, ...known) + 1
}

/**
 * Sets a baseline for a project and everything under it from the dates its tasks have now.
 * Each project gets a new note of its own, so a sub-project can be set anew by itself, and
 * no earlier note is touched. If one can't be written, those already written are taken back.
 *
 * Takes the plugin itself, or anything holding the same three. The index picks the new notes
 * up through the metadata cache and reports it with `onChange`.
 */
export async function setBaseline(
  source: { app: App; index: VaultIndex; store: TaskSource },
  projectPath: string,
  options: BaselineOptions = {}
): Promise<BaselineRef[]> {
  const { app } = source
  const date = options.date ?? today().toString()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !parsePlainDate(date)) throw new Error(t('plan.invalidDate'))
  const reason = options.reason?.trim() ?? ''
  const createdAt = new Date().toISOString()

  const drafts = await draftBaselines(source, projectPath)
  if (options.confirmed !== undefined && options.confirmed !== draftSignature(drafts)) throw new BaselineChangedError()

  const planned: { path: string; folder: string; ref: ProjectRef; baseline: Baseline }[] = []
  for (const { ref, version, tasks } of drafts) {
    const folder = projectBaselineFolder(app, ref.path)
    if (version > 1 && !reason) throw new BaselineReasonRequiredError(ref.title)
    const name = sanitizeFileName(ref.title).slice(0, 60).trim()
    planned.push({
      path: `${folder}/${name} v${version} ${date}.md`,
      folder,
      ref,
      baseline: { id: makeId(), projectId: ref.id, version, date, reason, createdAt, tasks }
    })
  }

  const written: TFile[] = []
  try {
    for (const { path, folder, ref, baseline } of planned) {
      await keepProjectId(app, ref)
      await ensureFolder(app, folder)
      if (findIgnoringCase(app, path)) throw new Error(t('store.noteExists', { file: path }))
      written.push(await app.vault.create(path, serializeBaseline(baseline, ref.title)))
    }
  } catch (e) {
    for (const file of written) await app.fileManager.trashFile(file)
    throw e
  }
  return planned.map(({ path, baseline }) => ({ ...baseline, path }))
}

/** A note without an id goes by its file name, which a rename would change under the baseline. */
export async function keepProjectId(app: App, ref: ProjectRef): Promise<void> {
  const file = app.vault.getAbstractFileByPath(ref.path)
  if (!(file instanceof TFile) || app.metadataCache.getFileCache(file)?.frontmatter?.id !== undefined) return
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm.id ??= ref.id
  })
}
