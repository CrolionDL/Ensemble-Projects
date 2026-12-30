import { type MilestoneMode, MILESTONE_MODES, t } from '@dotpm/core'
import { PARENT_MILESTONE, Popover, SegmentedControl } from '@dotpm/ui'

export interface MilestoneSet {
  label: string
  /** The project they are from, where the label can't say it. */
  project?: string
  ofParent: boolean
  mode: MilestoneMode
  onPick: (mode: MilestoneMode) => void
}

const label = (mode: MilestoneMode): string => t(mode === 'lines' ? 'milestones.linesShort' : `milestones.${mode}`)

/** The milestones of the project and of the one above, each with its color and what the view does with them. */
export function openMilestonesPopover(anchor: HTMLElement, sets: MilestoneSet[]): void {
  Popover.show({ anchor }, (contentEl) => {
    contentEl.addClass('pm-milestones-pop')
    for (const { label: name, project, ofParent, mode, onPick } of sets) {
      const row = contentEl.createDiv('pm-milestones-set')
      row.toggleClass(PARENT_MILESTONE, ofParent)
      row.createSpan('pm-milestone-mark')
      const text = row.createDiv('pm-milestones-name')
      text.createDiv({ text: name })
      if (project) text.createDiv({ cls: 'pm-milestones-project', text: project })
      const control = new SegmentedControl<MilestoneMode>(row, {
        options: MILESTONE_MODES.map((id) => ({ id, label: label(id) })),
        active: mode,
        onChange: onPick
      })
      control.el.setAttribute('role', 'group')
      control.el.setAttribute('aria-label', name)
    }
  })
}
