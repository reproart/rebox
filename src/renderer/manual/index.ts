import agentEn from './en/agent.md?raw'
import attachmentsEn from './en/attachments.md?raw'
import backupEn from './en/backup.md?raw'
import booksEn from './en/books.md?raw'
import chatsEn from './en/chats.md?raw'
import filesEn from './en/files.md?raw'
import knowledgeEn from './en/knowledge.md?raw'
import privacyEn from './en/privacy.md?raw'
import shellDocsEn from './en/shell-docs.md?raw'
import startEn from './en/start.md?raw'
import coreEn from './en/core.md?raw'
import localApiEn from './en/local-api.md?raw'
import tasksEn from './en/tasks.md?raw'
import telegramEn from './en/telegram.md?raw'
import voiceEn from './en/voice.md?raw'
import toolsEn from './en/tools.md?raw'
import troubleshootingEn from './en/troubleshooting.md?raw'
import webEn from './en/web.md?raw'
import agentRu from './ru/agent.md?raw'
import attachmentsRu from './ru/attachments.md?raw'
import backupRu from './ru/backup.md?raw'
import booksRu from './ru/books.md?raw'
import chatsRu from './ru/chats.md?raw'
import filesRu from './ru/files.md?raw'
import knowledgeRu from './ru/knowledge.md?raw'
import privacyRu from './ru/privacy.md?raw'
import shellDocsRu from './ru/shell-docs.md?raw'
import startRu from './ru/start.md?raw'
import coreRu from './ru/core.md?raw'
import localApiRu from './ru/local-api.md?raw'
import tasksRu from './ru/tasks.md?raw'
import telegramRu from './ru/telegram.md?raw'
import voiceRu from './ru/voice.md?raw'
import toolsRu from './ru/tools.md?raw'
import troubleshootingRu from './ru/troubleshooting.md?raw'
import webRu from './ru/web.md?raw'

/**
 * The user manual, bundled with the app so that it opens offline. Pages are Markdown, in English and
 * Russian; a page links to another with `](#page-id)`. The interface shows the Russian text when the
 * app language is Russian and the English text otherwise.
 */

export type ManualLanguage = 'en' | 'ru'

export interface ManualPage {
  id: string
  title: Record<ManualLanguage, string>
  text: Record<ManualLanguage, string>
}

export const MANUAL: ManualPage[] = [
  { id: 'start', title: { en: 'Quick start', ru: 'Быстрый старт' }, text: { en: startEn, ru: startRu } },
  { id: 'chats', title: { en: 'Chats and context', ru: 'Чаты и контекст' }, text: { en: chatsEn, ru: chatsRu } },
  {
    id: 'attachments',
    title: { en: 'Attachments and links', ru: 'Вложения и ссылки' },
    text: { en: attachmentsEn, ru: attachmentsRu },
  },
  { id: 'tools', title: { en: 'Tools', ru: 'Инструменты' }, text: { en: toolsEn, ru: toolsRu } },
  { id: 'core', title: { en: 'Core and artifacts', ru: 'Core и артефакты' }, text: { en: coreEn, ru: coreRu } },
  { id: 'files', title: { en: 'Files', ru: 'Файлы' }, text: { en: filesEn, ru: filesRu } },
  {
    id: 'shell-docs',
    title: { en: 'Shell and Docs', ru: 'Shell и Docs' },
    text: { en: shellDocsEn, ru: shellDocsRu },
  },
  { id: 'web', title: { en: 'Web search', ru: 'Веб-поиск' }, text: { en: webEn, ru: webRu } },
  {
    id: 'agent',
    title: { en: 'Agent, expert, second pass', ru: 'Агент, эксперт, второй проход' },
    text: { en: agentEn, ru: agentRu },
  },
  { id: 'tasks', title: { en: 'Scheduled tasks', ru: 'Задачи по расписанию' }, text: { en: tasksEn, ru: tasksRu } },
  {
    id: 'local-api',
    title: { en: 'Local API', ru: 'Локальный API' },
    text: { en: localApiEn, ru: localApiRu },
  },
  { id: 'books', title: { en: 'Books', ru: 'Книги' }, text: { en: booksEn, ru: booksRu } },
  { id: 'telegram', title: { en: 'Telegram', ru: 'Telegram' }, text: { en: telegramEn, ru: telegramRu } },
  { id: 'voice', title: { en: 'Voice input', ru: 'Голосовой ввод' }, text: { en: voiceEn, ru: voiceRu } },
  {
    id: 'knowledge',
    title: { en: 'Knowledge bases', ru: 'Базы знаний' },
    text: { en: knowledgeEn, ru: knowledgeRu },
  },
  { id: 'backup', title: { en: 'Backups', ru: 'Резервные копии' }, text: { en: backupEn, ru: backupRu } },
  {
    id: 'privacy',
    title: { en: 'Privacy and network', ru: 'Приватность и сеть' },
    text: { en: privacyEn, ru: privacyRu },
  },
  {
    id: 'troubleshooting',
    title: { en: 'If something does not work', ru: 'Если что-то не работает' },
    text: { en: troubleshootingEn, ru: troubleshootingRu },
  },
]

export function manualLanguage(appLanguage: string | undefined): ManualLanguage {
  return (appLanguage ?? '').toLowerCase().startsWith('ru') ? 'ru' : 'en'
}

export function findPage(id: string | undefined): ManualPage {
  return MANUAL.find((p) => p.id === id) ?? MANUAL[0]
}

export interface ManualHit {
  id: string
  title: string
  /** a line of the page around the first match */
  snippet: string
  matches: number
}

/** Pages that contain every word of the query (case does not matter), best first. */
export function searchManual(query: string, language: ManualLanguage): ManualHit[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1)
  if (words.length === 0) return []
  const hits: ManualHit[] = []
  for (const page of MANUAL) {
    const text = page.text[language]
    const lower = text.toLowerCase()
    if (!words.every((w) => lower.includes(w))) continue
    let matches = 0
    for (const w of words) matches += lower.split(w).length - 1
    // a hit in the title counts more
    const title = page.title[language]
    if (words.every((w) => title.toLowerCase().includes(w))) matches += 20
    const at = lower.indexOf(words[0])
    const lineStart = lower.lastIndexOf('\n', at) + 1
    const lineEnd = lower.indexOf('\n', at)
    const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
    hits.push({
      id: page.id,
      title,
      snippet: line
        .replace(/[#*`|>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160),
      matches,
    })
  }
  return hits.sort((a, b) => b.matches - a.matches)
}
