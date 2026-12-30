import { renderTaskLayoutEditor } from '#ui/taskLayout'
import { renderGridInputs } from '#ui/gridInputs'
import { UI_SCALES, applyUiScale } from './ui/uiScale'
import { App, Notice, Platform, PluginSettingTab, Setting, debounce, setIcon } from 'obsidian'
import type { SettingDefinitionItem, SettingDefinitionPage } from 'obsidian'
import type PMPlugin from './main'
import { openWorkCalendar } from '#modals/WorkCalendarModal'
import { scaleLabel } from './views/CalendarView'
import {
  type FieldMode,
  type PMSettings,
  CALENDAR_COLORS,
  CALENDAR_SCALES,
  DEFAULT_PALETTE_COLOR,
  DEFAULT_SETTINGS,
  PROJECT_PAGES,
  VIEW_MODES,
  type ViewMode,
  milestoneChoices,
  isDatedView,
  milestoneMode,
  parentMilestoneMode,
  importantPriorities,
  locale,
  priorityIconSetLabels,
  makeId,
  formatScale,
  parseScale,
  setDateFormat,
  shownFields,
  t,
  thresholdConflicts,
  tn,
  viewFieldLabel
} from '@dotpm/core'
import { saveShortcutLabel } from './utils'
import {
  dressSelects,
  renderFieldsPanel,
  renderCustomFieldFields,
  renderCustomFieldOptions,
  safeAsync
} from '@dotpm/ui'
import {
  countTaskNotesPaletteChanges,
  getTaskNotesApi,
  importTaskNotesPalettes,
  isTaskNotesInstalled
} from './integrations/tasknotes'
import { renderPaletteFields, renderStatusCategory } from './ui/PaletteListEditor'
import { modeLabels, rollupLabels } from './ui/ProgressRuleFields'
import { limitHint, parseLimit, thresholdLabel } from './ui/ThresholdFields'
import { renderPersonPicker } from './ui/PersonPicker'
import { generateToken } from './api/LocalApiServer'
import { type PaletteEdit, type PaletteOption, replaceBeforeRemoving } from './components/OptionReplacement'
import { askReplacements } from './modals/ReplaceOptionModal'
import { exportSettings, importSettings } from './modals/SettingsImportModal'

export type { PMSettings }
export { DEFAULT_SETTINGS }

/** One choice for the reader, kept as the two settings that hold it. */
const DEFAULT_PAGE = 'defaultPage'
/** Stands before the view whose milestones a control is for. */
const MILESTONES = 'milestones:'
/** The same for the milestones of the project above. */
const PARENT_MILESTONES = 'parentMilestones:'
const parentMilestonesView = (key: string): ViewMode | undefined =>
  VIEW_MODES.find((view) => key === PARENT_MILESTONES + view)
const milestonesView = (key: string): ViewMode | undefined => VIEW_MODES.find((view) => key === MILESTONES + view)

const SETTING_TABS = ['general', 'defaults', 'fields', 'progress', 'style', 'data'] as const
type SettingTab = (typeof SETTING_TABS)[number]
const TAB_ICONS: Record<SettingTab, string> = {
  general: 'sliders-horizontal',
  defaults: 'layout-template',
  fields: 'list-checks',
  progress: 'gauge',
  style: 'palette',
  data: 'database'
}

/** Every tab's groups stay in the page, so that search finds them all; the stylesheet shows one tab's. */
function onTab(tab: SettingTab, groups: SettingDefinitionItem[]): SettingDefinitionItem[] {
  return groups.map(
    (group) => ({ ...group, cls: `pm-settings-group pm-on-tab pm-on-tab--${tab}` }) as SettingDefinitionItem
  )
}

export class PMSettingTab extends PluginSettingTab {
  plugin: PMPlugin
  private tab: SettingTab = 'general'
  private searchWatch: MutationObserver | null = null
  /** A folder name is typed one character at a time; each sweep costs the whole vault. */
  private readonly rebuildIndex: () => void

  constructor(app: App, plugin: PMPlugin) {
    super(app, plugin)
    this.plugin = plugin
    this.icon = 'chart-gantt'
    dressSelects(this.containerEl)
    this.rebuildIndex = debounce(() => this.plugin.index.build(), 500)
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      this.tabBar(),
      ...onTab('general', [
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.general.heading'),
          items: [
            {
              name: t('settings.projectsFolder.name'),
              desc: t('settings.projectsFolder.desc'),
              aliases: ['projects folder', 'location'],
              control: {
                type: 'folder',
                key: 'projectsFolder',
                defaultValue: 'Projects',
                placeholder: t('settings.projectsFolder.placeholder')
              }
            },
            this.excludedFoldersPage(),
            {
              name: t('settings.saveTaskOnClose.name'),
              desc: t('settings.saveTaskOnClose.desc'),
              control: { type: 'toggle', key: 'saveTaskOnClose' }
            },
            {
              name: t('settings.saveShortcut.name'),
              desc: t('settings.saveShortcut.desc'),
              aliases: ['hotkey', 'keyboard'],
              control: {
                type: 'dropdown',
                key: 'editorSaveModifier',
                options: { Shift: saveShortcutLabel('Shift'), Mod: saveShortcutLabel('Mod') }
              }
            },
            {
              name: t('settings.showReleaseNotes.name'),
              desc: t('settings.showReleaseNotes.desc'),
              aliases: ['changelog', "what's new", 'update'],
              control: { type: 'toggle', key: 'showReleaseNotes' }
            }
          ]
        },
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.notifications.heading'),
          items: [
            {
              name: t('settings.notificationsEnabled.name'),
              desc: t('settings.notificationsEnabled.desc'),
              aliases: ['notifications', 'banner'],
              control: { type: 'toggle', key: 'notificationsEnabled' }
            },
            {
              name: t('settings.notificationLeadDays.name'),
              desc: t('settings.notificationLeadDays.desc'),
              aliases: ['notifications', 'reminders', 'lead time'],
              control: {
                type: 'slider',
                key: 'notificationLeadDays',
                min: 1,
                max: 14,
                step: 1,
                disabled: () => !this.plugin.settings.notificationsEnabled
              }
            }
          ]
        }
      ]),
      ...onTab('general', [this.workdaysGroup()]),
      ...onTab('defaults', [
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.opening.heading'),
          items: [
            {
              name: t('settings.defaultView.name'),
              desc: t('settings.defaultView.desc'),
              aliases: ['default view', 'click', 'project list', 'overview'],
              control: {
                type: 'dropdown',
                key: DEFAULT_PAGE,
                options: Object.fromEntries(PROJECT_PAGES.map((page) => [page, t(`views.${page}`)]))
              }
            },
            {
              name: t('settings.taskEditorSurface.name'),
              desc: t('settings.taskEditorSurface.desc'),
              control: {
                type: 'dropdown',
                key: 'taskEditorSurface',
                options: { modal: t('settings.taskEditorSurface.modal'), tab: t('settings.taskEditorSurface.tab') }
              }
            }
          ]
        },
        this.taskLayoutGroup(),
        this.viewGroup('table'),
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('views.gantt'),
          items: [
            this.viewFields('gantt'),
            this.viewMilestones('gantt'),
            this.viewParentMilestones('gantt'),
            {
              name: t('settings.ganttGranularity.name'),
              desc: t('settings.ganttGranularity.desc'),
              aliases: ['timeline', 'zoom'],
              control: {
                type: 'dropdown',
                key: 'ganttGranularity',
                options: {
                  day: t('granularity.day'),
                  week: t('granularity.week'),
                  month: t('granularity.month'),
                  quarter: t('granularity.quarter'),
                  year: t('granularity.year')
                }
              }
            },
            {
              name: t('settings.ganttWeekLabel.name'),
              desc: t('settings.ganttWeekLabel.desc'),
              aliases: ['timeline'],
              control: {
                type: 'dropdown',
                key: 'ganttWeekLabel',
                options: {
                  weekNumber: t('settings.ganttWeekLabel.weekNumber'),
                  dateRange: t('settings.ganttWeekLabel.dateRange'),
                  both: t('settings.ganttWeekLabel.both')
                }
              }
            },
            {
              name: t('timeline.gridLines'),
              desc: t('settings.gridLines.desc'),
              aliases: ['timeline', 'grid', 'lines'],
              control: { type: 'toggle', key: 'ganttGridLines' }
            }
          ]
        },
        this.viewGroup('kanban'),
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('views.calendar'),
          items: [
            this.viewFields('calendar'),
            this.viewMilestones('calendar'),
            this.viewParentMilestones('calendar'),
            {
              name: t('settings.calendarScale.name'),
              desc: t('settings.calendarScale.desc'),
              aliases: ['calendar', 'week', 'month'],
              control: {
                type: 'dropdown',
                key: 'calendarScale',
                options: Object.fromEntries(CALENDAR_SCALES.map((scale) => [scale, scaleLabel(scale)]))
              }
            },
            {
              name: t('settings.calendarGrid.name'),
              desc: t('settings.calendarGrid.desc'),
              aliases: ['calendar', 'months', 'year'],
              render: (setting: Setting) => {
                setting.setName(t('settings.calendarGrid.name')).setDesc(t('settings.calendarGrid.desc'))
                renderGridInputs(setting.controlEl, this.plugin.settings.calendarGrid, (grid) => {
                  this.plugin.settings.calendarGrid = grid
                  this.persist()
                })
              }
            },
            {
              name: t('calendar.colors'),
              desc: t('settings.calendarColor.desc'),
              aliases: ['calendar', 'color'],
              control: {
                type: 'dropdown',
                key: 'calendarColor',
                options: Object.fromEntries(CALENDAR_COLORS.map((color) => [color, t(`calendar.color.${color}`)]))
              }
            },
            {
              name: t('calendar.spans'),
              desc: t('settings.calendarSpans.desc'),
              aliases: ['calendar', 'duration'],
              control: { type: 'toggle', key: 'calendarSpans' }
            }
          ]
        },
        this.matrixGroup()
      ]),
      ...onTab('fields', [
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.taskFields.heading'),
          items: [this.statusesPage(), this.prioritiesPage(), this.customFieldsPage(), this.teamMembersPage()]
        }
      ]),
      ...onTab('progress', [
        this.progressGroup(),
        this.thresholdGroup(),
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.scheduling.heading'),
          items: [
            {
              name: t('settings.autoSchedule.name'),
              desc: t('settings.autoSchedule.desc'),
              aliases: ['dependencies'],
              control: { type: 'toggle', key: 'autoSchedule' }
            },
            {
              name: t('settings.sameDay.name'),
              desc: t('settings.sameDay.desc'),
              aliases: ['dependencies'],
              control: {
                type: 'toggle',
                key: 'sameDayDependencies',
                disabled: () => !this.plugin.settings.autoSchedule
              }
            },
            {
              name: t('settings.pullForward.name'),
              desc: t('settings.pullForward.desc'),
              aliases: ['dependencies'],
              control: {
                type: 'toggle',
                key: 'pullForwardOnEarlyFinish',
                disabled: () => !this.plugin.settings.autoSchedule
              }
            },
            {
              name: t('settings.followSource.name'),
              desc: t('settings.followSource.desc'),
              aliases: ['sub-project', 'sync', 'hand down'],
              control: { type: 'toggle', key: 'followSource' }
            },
            {
              name: t('settings.autoArchiveDays.name'),
              desc: t('settings.autoArchiveDays.desc'),
              aliases: ['archive', 'cleanup', 'done'],
              control: {
                type: 'slider',
                key: 'autoArchiveDays',
                min: 0,
                max: 90,
                step: 1
              }
            }
          ]
        }
      ]),
      ...onTab('style', [
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.style.heading'),
          items: [
            {
              name: t('settings.uiScale.name'),
              desc: t('settings.uiScale.desc'),
              aliases: ['appearance', 'size', 'zoom', 'font'],
              control: {
                type: 'slider',
                key: 'uiScale',
                min: UI_SCALES[0],
                max: UI_SCALES[UI_SCALES.length - 1],
                step: 10
              }
            },
            {
              name: t('settings.dateFormat.name'),
              desc: t('settings.dateFormat.desc'),
              aliases: ['appearance', 'date', 'moment'],
              control: { type: 'text', key: 'dateFormat', placeholder: 'YYYY-MM-DD' }
            },
            {
              name: t('settings.showTagColors.name'),
              desc: t('settings.showTagColors.desc'),
              aliases: ['appearance'],
              control: { type: 'toggle', key: 'showTagColors' }
            },
            {
              name: t('settings.priorityIcons.name'),
              desc: t('settings.priorityIcons.desc'),
              aliases: ['appearance', 'chevrons', 'signal'],
              control: {
                type: 'dropdown',
                key: 'priorityIcons',
                options: priorityIconSetLabels()
              }
            },
            {
              name: t('settings.showSubtreeConnections.name'),
              desc: t('settings.showSubtreeConnections.desc'),
              aliases: ['tree', 'indent', 'subtask'],
              control: { type: 'toggle', key: 'showSubtreeConnections' }
            },
            {
              name: t('settings.lineBorders.name'),
              desc: t('settings.lineBorders.desc'),
              aliases: ['grid', 'lines'],
              control: {
                type: 'dropdown',
                key: 'lineBorders',
                options: {
                  none: t('settings.lineBorders.none'),
                  horizontal: t('settings.lineBorders.horizontal'),
                  vertical: t('settings.lineBorders.vertical'),
                  both: t('settings.lineBorders.both')
                }
              }
            }
          ]
        }
      ]),
      ...onTab('data', [
        this.localApiGroup(),
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('settings.integrations.heading'),
          visible: () => isTaskNotesInstalled(this.app),
          items: [this.taskNotesPage()]
        },
        {
          type: 'group',
          cls: 'pm-settings-group',
          heading: t('transfer.heading'),
          items: [
            {
              name: t('transfer.export'),
              desc: t('transfer.exportDesc'),
              aliases: ['backup', 'json', 'transfer'],
              action: () => {
                safeAsync(() => exportSettings(this.plugin))()
              }
            },
            {
              name: t('transfer.import'),
              desc: t('transfer.importDesc'),
              aliases: ['restore', 'backup', 'json', 'transfer'],
              action: () => {
                safeAsync(async () => {
                  if (await importSettings(this.plugin)) this.update()
                })()
              }
            }
          ]
        }
      ])
    ]
  }

  private tabBar(): SettingDefinitionItem {
    return {
      name: t('settings.tabs'),
      searchable: false,
      render: (setting: Setting) => {
        const { settingEl } = setting
        settingEl.empty()
        settingEl.addClass('pm-settings-tabs')
        this.containerEl.addClass('pm-settings-page')
        settingEl.setAttribute('role', 'tablist')
        const buttons = SETTING_TABS.map((id) => {
          const button = settingEl.createEl('button', {
            cls: 'pm-settings-tab',
            attr: { role: 'tab' }
          })
          setIcon(button.createSpan('pm-settings-tab-icon'), TAB_ICONS[id])
          button.createSpan({ text: t(`settings.tab.${id}`) })
          button.addEventListener('click', () => {
            this.tab = id
            show()
            this.containerEl.scrollTop = 0
          })
          return { id, button }
        })
        // Wide enough to stay in view, the bar has to stand outside the group it is put in.
        settingEl.closest('.setting-group')?.addClass('pm-settings-tabs-group')
        const show = (): void => {
          this.containerEl.dataset.pmTab = this.tab
          for (const { id, button } of buttons) {
            button.toggleClass('is-active', id === this.tab)
            button.setAttribute('aria-selected', String(id === this.tab))
          }
        }
        show()
        this.followSearch(show)
      }
    }
  }

  /** Obsidian's search flashes the setting it leads to; that has to be on the tab in view. */
  private followSearch(show: () => void): void {
    this.searchWatch?.disconnect()
    this.searchWatch = new MutationObserver((changes) => {
      for (const { target } of changes) {
        if (!(target as HTMLElement).hasClass('is-flashing')) continue
        const group = (target as HTMLElement).closest('.pm-on-tab')
        const tab = SETTING_TABS.find((id) => group?.hasClass(`pm-on-tab--${id}`))
        if (!tab || tab === this.tab) continue
        this.tab = tab
        show()
        ;(target as HTMLElement).scrollIntoView({ block: 'center' })
      }
    })
    this.searchWatch.observe(this.containerEl, { subtree: true, attributeFilter: ['class'] })
  }

  /** What each view shows before anyone changes it there. */
  /** A view that has no settings but its fields. */
  private viewGroup(mode: FieldMode): SettingDefinitionItem {
    return {
      type: 'group',
      cls: 'pm-settings-group',
      heading: t(`views.${mode}`),
      items: [
        this.viewFields(mode),
        this.viewMilestones(mode),
        ...(isDatedView(mode) ? [this.viewParentMilestones(mode)] : [])
      ]
    }
  }

  /** How a view shows milestones until something else is picked in it. */
  private viewMilestones(view: ViewMode) {
    return {
      name: `${t(`views.${view}`)} · ${t('milestones.label')}`,
      desc: t(view === 'table' ? 'settings.milestones.tableDesc' : 'settings.milestones.desc'),
      aliases: ['milestone', 'hide', 'divider'],
      control: {
        type: 'dropdown' as const,
        key: `${MILESTONES}${view}`,
        options: Object.fromEntries(milestoneChoices(view).map((mode) => [mode, t(`milestones.${mode}`)]))
      }
    }
  }

  /** The same for the milestones of the project above, which stay out unless this says otherwise. */
  private viewParentMilestones(view: ViewMode) {
    return {
      name: `${t(`views.${view}`)} · ${t('milestones.parents')}`,
      desc: t('settings.milestones.parentsDesc'),
      aliases: ['milestone', 'parent', 'divider'],
      control: {
        type: 'dropdown' as const,
        key: `${PARENT_MILESTONES}${view}`,
        options: Object.fromEntries(milestoneChoices(view).map((mode) => [mode, t(`milestones.${mode}`)]))
      }
    }
  }

  /** The fields a view starts out with, folded away under their names. */
  private viewFields(mode: FieldMode) {
    const { settings } = this.plugin
    const catalog = { customFields: settings.customFields, multi: true }
    return {
      name: `${t(`views.${mode}`)} · ${t('settings.viewFields.name')}`,
      desc: t('settings.viewFields.desc'),
      aliases: ['columns', 'fields', 'card', 'label'],
      render: (setting: Setting) => {
        setting.setClass('pm-view-fields-setting')
        const root = setting.controlEl.createDiv('pm-settings-fold')
        const head = root.createEl('button', { cls: 'pm-settings-fold-head', attr: { 'aria-expanded': 'false' } })
        setIcon(head.createSpan('pm-settings-fold-arrow'), 'chevron-right')
        head.createSpan({ text: t('settings.viewFields.name') })
        const note = head.createSpan('pm-settings-fold-note')
        const list = (): void => {
          const shown = shownFields(settings.defaultFields, mode, catalog)
          note.setText(shown.map((id) => viewFieldLabel(id, catalog.customFields)).join(' · '))
        }
        list()
        const body = root.createDiv('pm-settings-fields')
        body.hide()
        body.createDiv({ cls: 'setting-item-description', text: t('settings.viewFields.desc') })
        renderFieldsPanel(body, {
          mode,
          only: true,
          fields: settings.defaultFields,
          catalog,
          onChange: () => {
            list()
            this.persist()
          }
        })
        head.addEventListener('click', () => {
          const open = head.getAttribute('aria-expanded') !== 'true'
          head.setAttribute('aria-expanded', String(open))
          body.toggle(open)
        })
      }
    }
  }

  private workdaysGroup(): SettingDefinitionItem {
    return {
      type: 'group',
      cls: 'pm-settings-group',
      heading: t('workdays.heading'),
      items: [
        {
          name: t('workdays.region'),
          desc: t('workdays.regionDesc'),
          aliases: ['holidays', 'calendar'],
          control: {
            type: 'dropdown',
            key: 'holidayRegion',
            options: { cn: t('workdays.region.cn'), none: t('workdays.region.none') }
          }
        },
        {
          name: t('workdays.calendar'),
          desc: t('workdays.calendarDesc'),
          aliases: ['holidays', 'weekend'],
          render: (setting: Setting) => {
            setting.addButton((button) =>
              button.setButtonText(t('workdays.open')).onClick(() => openWorkCalendar(this.plugin))
            )
          }
        },
        {
          name: t('workdays.countFirst'),
          desc: t('workdays.countFirstDesc'),
          aliases: ['working days', 'due'],
          control: { type: 'toggle', key: 'countFirstDay' }
        },
        {
          name: t('workdays.countLast'),
          desc: t('workdays.countLastDesc'),
          aliases: ['working days', 'due'],
          control: { type: 'toggle', key: 'countLastDay' }
        }
      ]
    }
  }

  getControlValue(key: string): unknown {
    const view = milestonesView(key)
    if (view) return milestoneMode(view, this.plugin.settings.defaultMilestones)
    const parents = parentMilestonesView(key)
    if (parents) return parentMilestoneMode(parents, {}, this.plugin.settings.defaultMilestones)
    if (key !== DEFAULT_PAGE) return super.getControlValue(key)
    const { projectSurface, defaultView } = this.plugin.settings
    return projectSurface === 'overview' ? 'overview' : defaultView
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const milestones = milestonesView(key)
    const parentMilestones = parentMilestonesView(key)
    if (key === DEFAULT_PAGE) {
      const mode = VIEW_MODES.find((entry) => entry === value)
      await super.setControlValue('projectSurface', mode ? 'tasks' : 'overview')
      if (mode) await super.setControlValue('defaultView', mode)
    } else if (milestones) {
      const defaults = { ...this.plugin.settings.defaultMilestones }
      const mode = milestoneChoices(milestones).find((choice) => choice === value)
      if (mode && mode !== 'rows') defaults[milestones] = mode
      else Reflect.deleteProperty(defaults, milestones)
      await super.setControlValue('defaultMilestones', defaults)
    } else if (parentMilestones) {
      const { parents = {}, ...own } = this.plugin.settings.defaultMilestones
      const rest = { ...parents }
      const mode = milestoneChoices(parentMilestones).find((choice) => choice === value)
      if (mode && mode !== 'hidden') rest[parentMilestones] = mode
      else Reflect.deleteProperty(rest, parentMilestones)
      const defaults = { ...own, ...(Object.keys(rest).length && { parents: rest }) }
      await super.setControlValue('defaultMilestones', defaults)
    } else {
      await super.setControlValue(key, value)
    }
    // Today's pass ran against the old window, so it has to run again to reflect the new one.
    if (key === 'autoArchiveDays') {
      this.plugin.settings.lastAutoArchiveDate = ''
      await this.plugin.autoArchiver.check()
    }
    if (key.startsWith('localApi')) await this.plugin.syncLocalApi()
    if (key === 'dateFormat') setDateFormat(this.plugin.settings.dateFormat)
    if (key === 'uiScale') applyUiScale(this.app, this.plugin.settings.uiScale)
    this.plugin.refreshViews()
    this.refreshDomState()
  }

  private async regenerateLocalApiToken(): Promise<void> {
    this.plugin.settings.localApiToken = generateToken()
    await this.plugin.saveSettings()
    this.update()
  }

  private progressGroup(): SettingDefinitionItem {
    const { settings } = this.plugin
    return {
      type: 'group',
      cls: 'pm-settings-group',
      heading: t('settings.progress.heading'),
      items: [
        {
          name: t('progress.rollup'),
          desc: t('progress.rollupDesc'),
          aliases: ['progress', 'weight'],
          control: { type: 'dropdown', key: 'progressRollup', options: rollupLabels() }
        },
        {
          name: t('progress.defaultWeight'),
          desc: t('progress.defaultWeightDesc'),
          aliases: ['progress', 'weight'],
          control: { type: 'number', key: 'defaultTaskWeight', min: 0, step: 'any' }
        },
        {
          name: t('progress.scale'),
          desc: t('progress.scaleDesc'),
          aliases: ['progress', 'step', 'levels'],
          render: (setting: Setting) => {
            setting.addText((text) => {
              text.setValue(formatScale(settings.progressScale))
              text.inputEl.addEventListener('change', () => {
                const scale = parseScale(text.getValue())
                if (scale === undefined) {
                  new Notice(t('progress.scaleInvalid'))
                  text.setValue(formatScale(settings.progressScale))
                  return
                }
                settings.progressScale = scale
                this.persist()
              })
            })
          }
        },
        {
          name: t('progress.ceiling'),
          desc: t('progress.ceilingDesc'),
          aliases: ['progress', 'review'],
          control: { type: 'slider', key: 'progressCeiling', min: 0, max: 100, step: 5 }
        },
        {
          name: t('progress.mode'),
          desc: t('progress.modeDesc'),
          aliases: ['progress', 'date', 'automatic'],
          control: { type: 'dropdown', key: 'progressMode', options: modeLabels() }
        },
        {
          name: t('progress.check'),
          desc: t('progress.checkDesc'),
          aliases: ['progress', 'reminder'],
          control: { type: 'number', key: 'checkEvery', min: 0, max: 365, step: 1 }
        }
      ]
    }
  }

  private thresholdGroup(): SettingDefinitionItem {
    const { settings } = this.plugin
    const points = (key: 'attentionLag' | 'delayedLag', desc: string) => ({
      name: thresholdLabel(key),
      desc,
      aliases: ['baseline', 'threshold', 'state'],
      control: {
        type: 'number' as const,
        key,
        min: 0,
        max: 100,
        step: 'any' as const,
        validate: (value: number) => (parseLimit(key, String(value)) === undefined ? t(limitHint(key)) : undefined)
      }
    })
    const days = (key: 'attentionDays' | 'delayedDays') => ({
      name: thresholdLabel(key),
      desc: t('plan.daysDesc'),
      aliases: ['baseline', 'threshold', 'state'],
      render: (setting: Setting) => {
        setting.addText((text) => {
          const { inputEl } = text
          inputEl.type = 'number'
          inputEl.min = '0'
          inputEl.step = '1'
          const show = (): void => {
            const value = settings[key]
            text.setValue(value === false ? '' : String(value))
            text.setPlaceholder(t('plan.thresholdOff'))
          }
          show()
          inputEl.addEventListener('change', () => {
            const typed = text.getValue().trim()
            // The browser hands over nothing for text it can't read as a number.
            const value = typed || inputEl.validity.badInput ? parseLimit(key, typed) : false
            if (value === undefined) new Notice(t(limitHint(key)))
            else {
              settings[key] = value
              this.persist()
              this.refreshDomState()
            }
            show()
          })
        })
      }
    })
    const conflict = (kind: 'lag' | 'days') => ({
      name: t('plan.conflictTitle'),
      desc: t(kind === 'lag' ? 'plan.conflictLag' : 'plan.conflictDays'),
      visible: () => thresholdConflicts(settings).includes(kind)
    })
    return {
      type: 'group',
      cls: 'pm-settings-group',
      heading: t('plan.thresholds'),
      items: [
        points('attentionLag', t('plan.attentionLagDesc')),
        points('delayedLag', t('plan.delayedLagDesc')),
        conflict('lag'),
        days('attentionDays'),
        days('delayedDays'),
        conflict('days')
      ]
    }
  }

  private localApiGroup(): SettingDefinitionItem {
    const enabled = (): boolean => this.plugin.settings.localApiEnabled
    return {
      type: 'group',
      cls: 'pm-settings-group',
      heading: t('settings.localApi.heading'),
      visible: () => Platform.isDesktopApp,
      items: [
        {
          name: t('settings.localApiEnabled.name'),
          desc: t('settings.localApiEnabled.desc', { port: String(this.plugin.settings.localApiPort) }),
          aliases: ['api', 'mcp', 'server', 'agent', 'local'],
          control: { type: 'toggle', key: 'localApiEnabled' }
        },
        {
          name: t('settings.localApiPort.name'),
          desc: t('settings.localApiPort.desc'),
          aliases: ['api', 'mcp'],
          control: {
            type: 'number',
            key: 'localApiPort',
            min: 1024,
            max: 65535,
            step: 1,
            validate: (value) =>
              Number.isInteger(value) && value >= 1024 && value <= 65535
                ? undefined
                : t('settings.localApiPort.invalid'),
            disabled: () => !enabled()
          }
        },
        {
          name: t('settings.localApiToken.name'),
          desc: t('settings.localApiToken.desc'),
          aliases: ['api', 'mcp', 'secret'],
          control: {
            type: 'text',
            key: 'localApiToken',
            validate: (value) => (value.trim().length >= 16 ? undefined : t('settings.localApiToken.invalid')),
            disabled: () => !enabled()
          }
        },
        {
          name: t('settings.regenerateToken.name'),
          desc: t('settings.regenerateToken.desc'),
          aliases: ['api', 'mcp', 'secret'],
          action: () => {
            void this.regenerateLocalApiToken()
          },
          disabled: () => !enabled()
        }
      ]
    }
  }

  private statusesPage(): SettingDefinitionPage {
    const statuses = this.plugin.settings.statuses
    return {
      type: 'page',
      name: t('settings.statuses.name'),
      desc: t('settings.statuses.desc'),
      displayValue: () => tn('settings.statusCount', this.plugin.settings.statuses.length),
      items: [
        {
          type: 'list',
          cls: 'pm-settings-group',
          heading: t('settings.statuses.name'),
          emptyState: t('settings.statuses.empty'),
          items: statuses.map((status) => ({
            name: status.label,
            render: (setting: Setting) => {
              setting.setClass('pm-palette-row')
              renderPaletteFields(setting.controlEl, status, () => this.persist())
              renderStatusCategory(setting.controlEl, status, () => this.persist())
            }
          })),
          onReorder: (from, to) => this.reorder(statuses, from, to),
          onDelete: (index) => this.deleteEntry('status', index),
          addItem: {
            name: t('settings.statuses.add'),
            action: () => {
              statuses.push({
                id: 'status-' + makeId().slice(0, 6),
                label: t('settings.statuses.newLabel'),
                color: DEFAULT_PALETTE_COLOR,
                icon: '',
                complete: false
              })
              this.persist()
              this.update()
            }
          }
        }
      ]
    }
  }

  private customFieldsPage(): SettingDefinitionPage {
    const fields = this.plugin.settings.customFields
    return {
      type: 'page',
      name: t('settings.customFields.name'),
      desc: t('settings.customFields.desc'),
      displayValue: () => tn('settings.fieldCount', this.plugin.settings.customFields.length),
      items: [
        {
          type: 'list',
          cls: 'pm-settings-group',
          heading: t('settings.customFields.name'),
          emptyState: t('settings.customFields.empty'),
          items: fields.map((field) => ({
            name: field.name,
            render: (setting: Setting) => {
              setting.setClass('pm-palette-row')
              setting.setClass('pm-cf-settings-row')
              renderCustomFieldFields(
                setting.controlEl,
                field,
                () => this.persist(),
                () => this.update()
              )
              renderCustomFieldOptions(setting.controlEl, field, () => this.persist())
            }
          })),
          onReorder: (from, to) => this.reorder(fields, from, to),
          onDelete: (index) => {
            fields.splice(index, 1)
            this.persist()
            this.update()
          },
          addItem: {
            name: t('settings.customFields.add'),
            action: () => {
              fields.push({ id: makeId(), name: t('settings.customFields.newLabel'), type: 'text' })
              this.persist()
              this.update()
            }
          }
        }
      ]
    }
  }

  private matrixGroup(): SettingDefinitionItem {
    const { settings } = this.plugin
    const named = (): string =>
      new Intl.ListFormat(locale()).format(
        importantPriorities(settings.priorities, settings.importantRanks).map((priority) => priority.label)
      )
    return {
      type: 'group' as const,
      cls: 'pm-settings-group',
      heading: t('views.matrix'),
      items: [
        this.viewFields('matrix'),
        this.viewMilestones('matrix'),
        {
          name: t('settings.importantRanks.name'),
          desc: t('settings.importantRanks.desc', { names: named() }),
          aliases: ['quadrant', 'important', 'eisenhower'],
          control: {
            type: 'slider' as const,
            key: 'importantRanks' as const,
            min: 1,
            max: Math.max(settings.priorities.length - 1, 1),
            step: 1
          }
        },
        {
          name: t('settings.urgentDays.name'),
          desc: t('settings.urgentDays.desc'),
          aliases: ['quadrant', 'urgent', 'eisenhower'],
          control: { type: 'slider' as const, key: 'urgentDays' as const, min: 0, max: 14, step: 1 }
        }
      ]
    }
  }

  private taskLayoutGroup(): SettingDefinitionItem {
    const { settings } = this.plugin
    return {
      type: 'group',
      cls: 'pm-settings-group',
      heading: t('taskLayout.name'),
      items: [
        {
          name: t('taskLayout.name'),
          desc: t('taskLayout.hint'),
          aliases: ['template', 'fields', 'task'],
          render: (setting: Setting) => {
            setting.setClass('pm-task-layout-setting')
            renderTaskLayoutEditor(setting.controlEl, settings.taskLayout, settings, (layout) => {
              settings.taskLayout = layout
              this.persist()
            })
          }
        }
      ]
    }
  }

  private prioritiesPage(): SettingDefinitionPage {
    const priorities = this.plugin.settings.priorities
    return {
      type: 'page',
      name: t('settings.priorities.name'),
      desc: t('settings.priorities.desc'),
      displayValue: () => tn('settings.priorityCount', this.plugin.settings.priorities.length),
      items: [
        {
          type: 'list',
          cls: 'pm-settings-group',
          heading: t('settings.priorities.name'),
          emptyState: t('settings.priorities.empty'),
          items: priorities.map((priority) => ({
            name: priority.label,
            render: (setting: Setting) => {
              setting.setClass('pm-palette-row')
              renderPaletteFields(setting.controlEl, priority, () => this.persist())
            }
          })),
          onReorder: (from, to) => this.reorder(priorities, from, to),
          onDelete: (index) => this.deleteEntry('priority', index),
          addItem: {
            name: t('settings.priorities.add'),
            action: () => {
              priorities.push({
                id: 'priority-' + makeId().slice(0, 6),
                label: t('settings.priorities.newLabel'),
                color: DEFAULT_PALETTE_COLOR,
                icon: ''
              })
              this.persist()
              this.update()
            }
          }
        }
      ]
    }
  }

  private taskNotesPage(): SettingDefinitionPage {
    const connected = (): boolean => getTaskNotesApi(this.app) !== null
    return {
      type: 'page',
      name: t('settings.taskNotes.name'),
      desc: t('settings.taskNotes.desc'),
      displayValue: () => this.taskNotesStatus(),
      status: () => (connected() ? null : 'warning'),
      items: [
        {
          type: 'list',
          cls: 'pm-settings-group',
          extraButtons: [
            (button) =>
              button
                .setIcon('refresh-cw')
                .setTooltip(t('settings.taskNotes.import'))
                .setDisabled(!connected())
                .onClick(() => this.importFromTaskNotes())
          ],
          items: [
            {
              name: t('settings.taskNotes.palettes.name'),
              desc: t('settings.taskNotes.palettes.desc'),
              render: (setting: Setting) => {
                setting.controlEl.createDiv({ cls: 'setting-item-value', text: this.taskNotesStatus() })
              }
            }
          ]
        }
      ]
    }
  }

  /** Whether an import would change anything right now. */
  private taskNotesStatus(): string {
    const api = getTaskNotesApi(this.app)
    if (!api) return t('settings.taskNotes.updateRequired')
    const { added, updated } = countTaskNotesPaletteChanges(api, this.plugin.settings)
    const total = added + updated
    return total === 0 ? t('settings.taskNotes.upToDate') : tn('settings.changeCount', total)
  }

  private excludedFoldersPage(): SettingDefinitionPage {
    const folders = this.plugin.settings.excludedFolders
    return {
      type: 'page',
      name: t('settings.excludedFolders.name'),
      desc: t('settings.excludedFolders.desc'),
      displayValue: () => tn('settings.folderCount', this.plugin.settings.excludedFolders.length),
      items: [
        {
          type: 'list',
          cls: 'pm-settings-group',
          heading: t('settings.excludedFolders.name'),
          emptyState: t('settings.excludedFolders.empty'),
          items: folders.map((folder, index) => ({
            name: folder || t('settings.excludedFolders.unnamed'),
            render: (setting: Setting) => {
              setting.setClass('pm-palette-row')
              setting.addText((text) =>
                text
                  .setPlaceholder(t('settings.excludedFolders.placeholder'))
                  .setValue(folder)
                  .onChange((value) => {
                    this.plugin.settings.excludedFolders[index] = value
                    this.persist()
                    this.rebuildIndex()
                  })
              )
            }
          })),
          onDelete: (index) => {
            folders.splice(index, 1)
            this.persist()
            this.plugin.index.build()
            this.update()
          },
          addItem: {
            name: t('settings.excludedFolders.add'),
            action: () => {
              folders.push('')
              this.persist()
              this.update()
            }
          }
        }
      ]
    }
  }

  private teamMembersPage(): SettingDefinitionPage {
    const members = this.plugin.settings.globalTeamMembers
    return {
      type: 'page',
      name: t('settings.teamMembers.name'),
      desc: t('settings.teamMembers.desc'),
      displayValue: () => tn('settings.personCount', this.plugin.settings.globalTeamMembers.length),
      items: [
        {
          name: t('settings.peopleFolder.name'),
          desc: t('settings.peopleFolder.desc'),
          aliases: ['people', 'person notes'],
          control: {
            type: 'folder',
            key: 'peopleFolder',
            defaultValue: 'People',
            placeholder: t('settings.peopleFolder.placeholder')
          }
        },
        {
          name: t('settings.teamMembersList.name'),
          desc: t('settings.teamMembersList.desc'),
          render: (setting: Setting) => {
            renderPersonPicker({
              container: setting.controlEl,
              plugin: this.plugin,
              sourcePath: '',
              addLabel: t('people.addMember'),
              selected: () => this.plugin.settings.globalTeamMembers,
              add: (value) => {
                members.push(value)
                this.persist()
              },
              remove: (value) => {
                const index = members.indexOf(value)
                if (index >= 0) members.splice(index, 1)
                this.persist()
              }
            })
          }
        }
      ]
    }
  }

  private persist(): void {
    void this.plugin.saveSettings()
    this.plugin.refreshViews()
  }

  private reorder<T>(items: T[], from: number, to: number): void {
    const [moved] = items.splice(from, 1)
    items.splice(to, 0, moved)
    this.persist()
    this.update()
  }

  /** Options still in use are replaced first. Backing out of that leaves the list alone. */
  private readonly deleteEntry = safeAsync(async (field: 'status' | 'priority', index: number) => {
    const { settings } = this.plugin
    const key = field === 'status' ? 'statuses' : 'priorities'
    const entries: PaletteOption[] = settings[key]
    if (entries.length <= 1) {
      new Notice(t(field === 'status' ? 'settings.atLeastOneStatus' : 'settings.atLeastOnePriority'))
      return
    }
    const { id } = entries[index]
    const after = entries.filter((entry) => entry.id !== id)
    const edit: PaletteEdit = { key, path: null, before: [...entries], after }
    if (await replaceBeforeRemoving(this.plugin, [edit], { ask: (groups) => askReplacements(this.app, groups) })) {
      // Found again by id: the list may have been edited while the question was open.
      const live: PaletteOption[] = settings[key]
      const at = live.findIndex((entry) => entry.id === id)
      if (at >= 0) live.splice(at, 1)
      this.persist()
    }
    this.update()
  })

  private importFromTaskNotes(): void {
    const api = getTaskNotesApi(this.app)
    if (!api) {
      new Notice(t('settings.taskNotes.required'))
      return
    }
    const { added, updated } = importTaskNotesPalettes(api, this.plugin.settings)
    this.persist()
    this.update()
    new Notice(
      added || updated ? t('settings.taskNotes.imported', { added, updated }) : t('settings.taskNotes.alreadyMatch')
    )
  }
}
