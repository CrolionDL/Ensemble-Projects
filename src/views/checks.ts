import { Notice } from 'obsidian'
import type PMPlugin from '#main'
import type { ProjectRef, TaskRef } from '#store'
import { type Task, findTaskById, t, today, tn } from '@dotpm/core'
import { safeAsync, setTooltip } from '@dotpm/ui'

/** How long a task has gone without a look, and the button saying its progress is still right. */
export function renderCheckActions(
  row: HTMLElement,
  plugin: PMPlugin,
  project: ProjectRef,
  task: TaskRef,
  days: number
): void {
  row.createSpan({ cls: 'pm-check-days', text: tn('check.days', days) })
  const button = row.createEl('button', { cls: 'pm-plan-link pm-check-confirm', text: t('check.unchanged') })
  setTooltip(button, t('check.unchangedHint'))
  button.addEventListener(
    'click',
    safeAsync(async () => {
      button.disabled = true
      try {
        if (await confirmProgress(plugin, project.path, task.id)) {
          row.remove()
          new Notice(t('check.done', { title: task.title }))
        }
      } finally {
        button.disabled = false
      }
    })
  )
}

/** Counts a task's progress as looked at today, leaving the number as it is. */
export async function confirmProgress(plugin: PMPlugin, projectPath: string, taskId: string): Promise<boolean> {
  const project = await plugin.store.loadProjectByPath(projectPath)
  if (!project || !findTaskById(project, taskId)) return false
  await plugin.store.updateTask(project, taskId, { checkedOn: today().toString() } satisfies Partial<Task>)
  return true
}

/** What a page has to redraw for when the tasks to check change. */
export const checksSignature = (plugin: PMPlugin, refs: ProjectRef[]): unknown =>
  plugin.index.checksDue(refs).map(({ task, days }) => [task.id, task.title, days])
