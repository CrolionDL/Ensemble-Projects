import { type App, ButtonComponent, Modal, Setting } from 'obsidian'
import { t, tn } from '@dotpm/core'
import { dressSelect } from '@dotpm/ui'
import { type ReplacementGroup, groupCount } from '../components/OptionReplacement'

const MAX_NAMED = 5

/** Opens over the settings as well as over a page. */
export class ReplaceOptionModal extends Modal {
  private picks: (string | null)[]
  private confirmed = false

  constructor(
    app: App,
    private groups: ReplacementGroup[],
    private resolve: (picks: string[] | null) => void
  ) {
    super(app)
    this.picks = groups.map(() => null)
  }

  onOpen(): void {
    this.setTitle(t('replace.title'))
    this.contentEl.createEl('p', { text: t('replace.intro') })
    let confirm: ButtonComponent | null = null
    this.groups.forEach((group, i) => {
      const setting = new Setting(this.contentEl)
        .setName(`${group.from.label} · ${tn('count.tasks', groupCount(group))}`)
        .setDesc(this.where(group))
      setting.addDropdown((dropdown) => {
        dropdown.addOption('', t('replace.pick'))
        for (const option of group.options) dropdown.addOption(option.id, option.label)
        dropdown.selectEl.setAttribute('aria-label', t('replace.pickFor', { option: group.from.label }))
        dressSelect(dropdown.selectEl)
        dropdown.onChange((id) => {
          this.picks[i] = id || null
          setting.setDesc([this.where(group), this.consequence(group, id)].filter(Boolean).join(' '))
          confirm?.setDisabled(this.picks.includes(null))
        })
      })
    })
    const buttons = this.contentEl.createDiv('modal-button-container')
    confirm = new ButtonComponent(buttons)
      .setButtonText(t('replace.confirm'))
      .setCta()
      .setDisabled(true)
      .onClick(() => {
        if (this.picks.includes(null)) return
        this.confirmed = true
        this.close()
      })
    new ButtonComponent(buttons).setButtonText(t('common.cancel')).onClick(() => this.close())
  }

  private where(group: ReplacementGroup): string {
    const names = group.uses
      .slice(0, MAX_NAMED)
      .map(({ project, archived }) => (archived ? t('replace.archived', { title: project.title }) : project.title))
      .join(', ')
    const more = group.uses.length - MAX_NAMED
    return more > 0
      ? t('replace.usedInMore', { projects: names, count: more })
      : t('replace.usedIn', { projects: names })
  }

  /** Crossing into or out of a finished status stamps or clears dates, which the reader can't see from here. */
  private consequence(group: ReplacementGroup, id: string): string {
    const to = group.options.find((option) => option.id === id)
    if (!to || !('complete' in to) || !('complete' in group.from) || to.complete === group.from.complete) return ''
    return t(to.complete ? 'replace.finishes' : 'replace.reopens')
  }

  onClose(): void {
    this.contentEl.empty()
    this.resolve(this.confirmed ? this.picks.filter((id) => id !== null) : null)
  }
}

export function askReplacements(app: App, groups: ReplacementGroup[]): Promise<string[] | null> {
  return new Promise((resolve) => {
    new ReplaceOptionModal(app, groups, resolve).open()
  })
}
