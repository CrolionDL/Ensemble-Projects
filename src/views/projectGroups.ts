import type PMPlugin from '#main'
import type { ProjectScope } from '#store'
import type { Project } from '@dotpm/core'
import type { ProjectGroup } from '@dotpm/ui'

/** Each project in scope as a heading over its tasks, under its nearest ancestor in scope. */
export function projectGroups(plugin: PMPlugin, scope: ProjectScope): (ProjectGroup & { project: Project })[] {
  const { index } = plugin
  const idByPath = new Map(scope.projects.map((project) => [project.filePath, project.id]))
  return scope.projects.map((project) => {
    const parent = [...index.ancestorRefs(project.filePath)].reverse().find((ref) => idByPath.has(ref.path))
    const ref = index.projectRef(project.filePath)
    const progress = ref ? index.progressOf(ref) : null
    return {
      project,
      id: project.id,
      title: project.title,
      color: project.color,
      parentId: (parent && idByPath.get(parent.path)) ?? null,
      progress: progress === null ? null : Math.round(progress)
    }
  })
}
