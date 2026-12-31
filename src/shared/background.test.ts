import { describe, expect, it } from 'vitest'
import {
  backgroundStatus,
  cleanTasksReport,
  closeAction,
  closeQuestion,
  firstTimeNote,
  langOf,
  trayTexts,
} from './background'
import { BRAND } from './brand'
import { type ScheduledTask, waitingTasks } from './tasks'

const none = { tasks: 0, reactions: 0, telegram: false, api: false }
const some = { ...none, tasks: 3 }

describe('closing the window', () => {
  it('closes it as before when nothing would go on without it', () => {
    for (const platform of ['darwin', 'win32', 'linux']) {
      expect(closeAction({ platform, quitting: false, work: none })).toBe('close')
      expect(closeAction({ platform, quitting: false, onClose: 'stay', work: none })).toBe('close')
    }
  })
  it('hides it when there is work, and asks first on Linux', () => {
    for (const work of [some, { ...none, reactions: 1 }, { ...none, telegram: true }, { ...none, api: true }]) {
      expect(closeAction({ platform: 'darwin', quitting: false, work })).toBe('hide')
      expect(closeAction({ platform: 'win32', quitting: false, work })).toBe('hide')
      expect(closeAction({ platform: 'linux', quitting: false, work })).toBe('ask')
    }
  })
  it('does what the user chose', () => {
    expect(closeAction({ platform: 'linux', quitting: false, onClose: 'stay', work: some })).toBe('hide')
    expect(closeAction({ platform: 'darwin', quitting: false, onClose: 'quit', work: some })).toBe('close')
  })
  it('never stands in the way of quitting', () => {
    for (const platform of ['darwin', 'win32', 'linux'])
      expect(closeAction({ platform, quitting: true, onClose: 'stay', work: some })).toBe('close')
  })
})

describe('what is shown', () => {
  it('in the settings', () => {
    expect(backgroundStatus({}, 'darwin', none)).toMatchObject({ stay: true, asks: false })
    expect(backgroundStatus({}, 'linux', none)).toMatchObject({ stay: false, asks: true })
    expect(backgroundStatus({ onClose: 'stay' }, 'linux', none)).toMatchObject({ stay: true, asks: false })
  })
  it('names the work and the way out', () => {
    expect(firstTimeNote({ ...some, telegram: true }, 'ru', 'darwin')).toEqual({
      title: `${BRAND.name} продолжает работать`,
      body: 'Работают без окна: задачи (3), Telegram. Выйти: Cmd+Q.',
    })
    expect(firstTimeNote(some, 'en', 'win32').body).toContain('Exit in the menu')
    expect(closeQuestion(some, 'en').buttons).toEqual(['Keep working', 'Quit'])
  })
  it('has the next task in the tray menu, when there is one', () => {
    const at = new Date(2027, 0, 1, 9, 0).getTime()
    expect(trayTexts('ru', { count: 1, next: { name: 'Новости', at } }, at - 1000).next).toMatch(
      /^Ближайшая задача: Новости, .*09:00$/
    )
    expect(trayTexts('ru', { count: 1, next: { name: 'Новости', at } }, at + 1000).next).toBeUndefined()
    expect(trayTexts('en', undefined, at)).toEqual({ show: 'Show/Hide', exit: 'Exit' })
    expect(langOf('zh-Hans')).toBe('zh')
    expect(langOf(undefined)).toBe('en')
  })
})

it('takes only a report from the page', () => {
  expect(cleanTasksReport({ count: 2, next: { name: 'A', at: 5 }, more: 1 })).toEqual({
    count: 2,
    next: { name: 'A', at: 5 },
  })
  expect(cleanTasksReport({ count: 1, next: { name: 5 } })).toEqual({ count: 1 })
  for (const bad of [null, 'x', {}, { count: -1 }, { count: 1.5 }]) expect(cleanTasksReport(bad)).toBeUndefined()
})

it('counts the tasks that wait, and names the first', () => {
  const task = (name: string, nextRunAt: number | null, enabled = true) =>
    ({ name, nextRunAt, enabled }) as ScheduledTask
  expect(waitingTasks([task('B', 20), task('A', 10), task('off', 1, false), task('ran once', null)])).toEqual({
    count: 2,
    next: { name: 'A', at: 10 },
  })
  expect(waitingTasks([task('off', 1, false)])).toEqual({ count: 0 })
})
