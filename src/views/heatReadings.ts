import type { SnapshotRef } from '#store'
import { type SnapshotProject, pointsText, weekOf } from '@dotpm/core'

export interface Reading {
  snapshot: SnapshotRef
  project: SnapshotProject
}

/** What each week's last snapshot says about a project, by the Monday the week starts on. */
export function weeklyReadings(snapshots: SnapshotRef[], projectId: string): Map<string, Reading> {
  const weeks = new Map<string, Reading>()
  for (const snapshot of snapshots) {
    const project = snapshot.projects.find((entry) => entry.id === projectId)
    if (project) weeks.set(weekOf(snapshot.date), { snapshot, project })
  }
  return weeks
}

/** "−10.6", "+3" or "0". */
export function signedPoints(deviation: number, project: SnapshotProject): string {
  const points = pointsText(deviation, project)
  if (points === '0') return points
  return `${deviation < 0 ? '−' : '+'}${points}`
}
