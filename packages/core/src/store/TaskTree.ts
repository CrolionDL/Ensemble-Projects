import type { Task } from '../types'

/** A task note as read, with its links already followed to ids. */
export interface TaskNode {
  task: Task
  subtaskIds: string[]
  parentId: string | null
}

/**
 * One note to an id. A live task stands in front of an archived one it took the place of. Two
 * live ones shouldn't be; the older is shown until someone settles which of them keeps the id.
 */
function oneToAnId(nodes: TaskNode[]): Map<string, TaskNode> {
  const byId = new Map<string, TaskNode>()
  const age = ({ task }: TaskNode): string => `${task.createdAt || '9'} ${task.filePath ?? ''}`
  for (const node of nodes) {
    const known = byId.get(node.task.id)
    const [was, is] = [Boolean(known?.task.archived), Boolean(node.task.archived)]
    if (!known || (was && !is) || (was === is && age(node) < age(known))) byId.set(node.task.id, node)
  }
  return byId
}

/**
 * Puts tasks under their parents. A task sits in one place whatever the notes say: under the
 * parent listing it, its own word deciding between several, or under the one it names itself.
 * The project's list only orders those without one. Links going round in a circle are cut.
 */
export function buildTaskTree(nodes: TaskNode[], topIds: string[]): Task[] {
  const byId = oneToAnId(nodes)
  const parentOf = new Map<string, string>()
  for (const [id, { subtaskIds }] of byId) {
    for (const sub of subtaskIds) {
      if (sub === id || !byId.has(sub)) continue
      if (!parentOf.has(sub) || byId.get(sub)?.parentId === id) parentOf.set(sub, id)
    }
  }
  for (const [id, { parentId }] of byId) {
    if (parentId && parentId !== id && !parentOf.has(id) && byId.has(parentId)) parentOf.set(id, parentId)
  }

  const listed = new Set(topIds)
  const settled = new Set<string>()
  for (const id of byId.keys()) {
    const path: string[] = []
    let at: string | undefined = id
    while (at !== undefined && !settled.has(at) && !path.includes(at)) {
      path.push(at)
      at = parentOf.get(at)
    }
    if (at !== undefined && !settled.has(at)) {
      const circle = path.slice(path.indexOf(at))
      parentOf.delete(circle.find((entry) => listed.has(entry)) ?? circle[0])
    }
    for (const entry of path) settled.add(entry)
  }

  const children = new Map<string, string[]>()
  for (const [id, { subtaskIds }] of byId) {
    children.set(
      id,
      [...new Set(subtaskIds)].filter((sub) => parentOf.get(sub) === id)
    )
  }
  for (const [id, parentId] of parentOf) {
    const siblings = children.get(parentId)
    if (siblings && !siblings.includes(id)) siblings.push(id)
  }
  const taskOf = (id: string): Task[] => {
    const node = byId.get(id)
    return node ? [node.task] : []
  }
  for (const [id, { task }] of byId) task.subtasks = (children.get(id) ?? []).flatMap(taskOf)
  return [...new Set([...topIds, ...byId.keys()])].filter((id) => !parentOf.has(id)).flatMap(taskOf)
}
