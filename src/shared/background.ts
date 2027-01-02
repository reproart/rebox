import { BRAND } from './brand'

/**
 * Working with the window closed. The page of the window is what runs tasks, answers reactions and Telegram, and serves
 * the local API, so closing it stops all of that. When there is such work, the window is hidden instead of closed; with
 * none, closing does what it always did. This file only decides; main.ts does it.
 */

/** What waits for its time or for a message while nobody looks at the window */
export interface BackgroundWork {
  tasks: number
  reactions: number
  telegram: boolean
  api: boolean
}

/** What the page tells of its tasks (they are stored there): kept, to know of them before the page is up */
export interface TasksReport {
  count: number
  next?: { name: string; at: number }
}

export type OnClose = 'stay' | 'quit'

export interface StoredBackground {
  /** the user's choice; unset: hide on macOS and Windows, ask on Linux */
  onClose?: OnClose
  /** the note that Rebox goes on was shown */
  told?: boolean
  tasks?: TasksReport
  /** the entry that starts Rebox with the computer was written so that it says it is that (--hidden) */
  loginEntry?: boolean
}

/** What the settings show */
export interface BackgroundStatus {
  stay: boolean
  /** Linux, before the first answer: closing asks */
  asks: boolean
  work: BackgroundWork
}

/** The argument of the entry that starts Rebox with the computer (Windows and Linux) */
export const HIDDEN_ARG = '--hidden'

export const hasWork = (w: BackgroundWork) => w.tasks > 0 || w.reactions > 0 || w.telegram || w.api

/**
 * Where the app stays in the dock (macOS) or in the tray (Windows) after its window is closed, it looks as if it worked,
 * so it should. On Linux closing the window quits (the tray is often not visible there), and that is not changed without
 * asking.
 */
export function closeAction(s: {
  platform: string
  quitting: boolean
  onClose?: OnClose
  work: BackgroundWork
}): 'close' | 'hide' | 'ask' {
  if (s.quitting || !hasWork(s.work)) return 'close'
  if (s.onClose) return s.onClose === 'stay' ? 'hide' : 'close'
  return s.platform === 'linux' ? 'ask' : 'hide'
}

export function backgroundStatus(stored: StoredBackground, platform: string, work: BackgroundWork): BackgroundStatus {
  const asks = !stored.onClose && platform === 'linux'
  return { stay: stored.onClose ? stored.onClose === 'stay' : !asks, asks, work }
}

/** Only what is a report; undefined for anything else the page may send */
export function cleanTasksReport(raw: unknown): TasksReport | undefined {
  const r = raw as TasksReport | null
  if (!r || typeof r !== 'object' || !Number.isInteger(r.count) || r.count < 0) return undefined
  const next = r.next
  return next && typeof next.name === 'string' && Number.isFinite(next.at)
    ? { count: r.count, next: { name: next.name.slice(0, 120), at: next.at } }
    : { count: r.count }
}

type Lang = 'en' | 'ru' | 'zh'
export const langOf = (language?: string): Lang =>
  language?.startsWith('ru') ? 'ru' : language?.startsWith('zh') ? 'zh' : 'en'

const TEXTS = {
  en: {
    show: 'Show/Hide',
    exit: 'Exit',
    next: 'Next task',
    goesOn: `${BRAND.name} goes on working`,
    waiting: 'Working without the window',
    tasks: 'tasks',
    reactions: 'reactions',
    telegram: 'Telegram',
    api: 'local API',
    quitMac: 'To quit: Cmd+Q.',
    quitTray: 'To quit: Exit in the menu of its tray icon.',
    question: `Keep ${BRAND.name} working without the window?`,
    stay: 'Keep working',
    quit: 'Quit',
    detail: `They need ${BRAND.name} running. To get the window back, start ${BRAND.name} again or use its tray icon. You can change this in Settings → General Settings → Work and network.`,
  },
  ru: {
    show: 'Показать/скрыть',
    exit: 'Выход',
    next: 'Ближайшая задача',
    goesOn: `${BRAND.name} продолжает работать`,
    waiting: 'Работают без окна',
    tasks: 'задачи',
    reactions: 'реакции',
    telegram: 'Telegram',
    api: 'локальный API',
    quitMac: 'Выйти: Cmd+Q.',
    quitTray: 'Выйти: «Выход» в меню значка в трее.',
    question: `Оставить ${BRAND.name} работать без окна?`,
    stay: 'Оставить работать',
    quit: 'Выйти',
    detail: `Им нужен запущенный ${BRAND.name}. Чтобы вернуть окно, запустите ${BRAND.name} ещё раз или нажмите его значок в трее. Изменить это можно в «Настройки → Общие».`,
  },
}

const textsOf = (lang: Lang) => (lang === 'zh' ? { ...TEXTS.en, show: '显示/隐藏', exit: '退出' } : TEXTS[lang])

/** "Working without the window: tasks (3), Telegram." */
export function workLine(work: BackgroundWork, lang: Lang): string {
  const t = textsOf(lang)
  const parts = [
    ...(work.tasks ? [`${t.tasks} (${work.tasks})`] : []),
    ...(work.reactions ? [`${t.reactions} (${work.reactions})`] : []),
    ...(work.telegram ? [t.telegram] : []),
    ...(work.api ? [t.api] : []),
  ]
  return `${t.waiting}: ${parts.join(', ')}.`
}

export function firstTimeNote(work: BackgroundWork, lang: Lang, platform: string) {
  const t = textsOf(lang)
  return { title: t.goesOn, body: `${workLine(work, lang)} ${platform === 'darwin' ? t.quitMac : t.quitTray}` }
}

export function closeQuestion(work: BackgroundWork, lang: Lang) {
  const t = textsOf(lang)
  return { message: t.question, detail: `${workLine(work, lang)} ${t.detail}`, buttons: [t.stay, t.quit] }
}

/** The menu of the tray icon: `next` is a line to read, not to press */
export function trayTexts(lang: Lang, tasks: TasksReport | undefined, now: number) {
  const t = textsOf(lang)
  const next = tasks?.next
  if (!tasks?.count || !next || next.at < now) return { show: t.show, exit: t.exit }
  const name = next.name.length > 40 ? `${next.name.slice(0, 39)}…` : next.name
  // the date is always there: the menu is made once and read later, when "today" is another day
  const at = new Date(next.at).toLocaleString(lang, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
  return { show: t.show, exit: t.exit, next: `${t.next}: ${name}, ${at}` }
}
