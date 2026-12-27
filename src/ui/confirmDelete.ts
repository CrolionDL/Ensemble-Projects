import { TFile, TFolder } from 'obsidian'
import type PMPlugin from '#main'
import { type Task, flattenTasks, t, tn } from '@dotpm/core'
import { confirmDialog } from './ModalFactory'

const MAX_TITLES = 5

function filesIn(folder: TFolder): number {
  return folder.children.reduce(
    (sum, child) => sum + (child instanceof TFolder ? filesIn(child) : child instanceof TFile ? 1 : 0),
    0
  )
}

export interface DeletionReach {
  /** The tasks asked for, leaving out any under another of them. */
  titles: string[]
  subtasks: number
  attachments: number
}

/** What deleting these tasks takes along: everything under them, and the files kept with their notes. */
export function deletionReach(plugin: Pick<PMPlugin, 'app'>, tasks: Task[]): DeletionReach {
  const under = new Set(tasks.flatMap((task) => flattenTasks(task.subtasks).map((flat) => flat.task.id)))
  const roots = tasks.filter((task) => !under.has(task.id))
  const all = flattenTasks(roots).map((flat) => flat.task)
  const attachments = all.reduce((sum, { filePath }) => {
    const folder = filePath ? plugin.app.vault.getAbstractFileByPath(filePath.replace(/\.md$/, '')) : null
    return folder instanceof TFolder ? sum + filesIn(folder) : sum
  }, 0)
  return { titles: roots.map((task) => task.title), subtasks: all.length - roots.length, attachments }
}

/** The one question every way of deleting tasks asks first. `hidden` of them aren't in the list as it stands. */
export function confirmDeleteTasks(plugin: Pick<PMPlugin, 'app'>, tasks: Task[], hidden = 0): Promise<boolean> {
  const { titles, subtasks, attachments } = deletionReach(plugin, tasks)
  const more = titles.length - MAX_TITLES
  const names = titles.slice(0, MAX_TITLES).map((title) => t('task.quoted', { title }))
  const lines = [
    titles.length === 1 ? t('task.deleteConfirm', { title: titles[0] }) : tn('table.deleteTasksConfirm', titles.length),
    ...(titles.length > 1 ? names : []),
    ...(more > 0 ? [tn('task.andMore', more)] : []),
    ...(subtasks ? [tn('task.deleteSubtasks', subtasks)] : []),
    ...(attachments ? [tn('task.deleteAttachments', attachments)] : []),
    ...(hidden ? [tn('task.deleteHidden', hidden)] : []),
    t('task.deleteWhere')
  ]
  return confirmDialog(plugin.app, lines.join('\n'))
}
