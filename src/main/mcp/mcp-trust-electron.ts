import path from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { FILES_SERVER_COMMAND } from '../../shared/mcp-files'
import { getSettings } from '../store-node'
import { McpTrust, type StdioParams, type TrustQuestion } from './mcp-trust'

/** The MCP trust store of this app (see mcp-trust.ts), asking in native dialogs */

const TEXT = {
  en: {
    commandTitle: 'Start an MCP server?',
    command: 'Rebox is about to start this program as an MCP server. It runs on your computer with your rights.',
    args: 'Arguments',
    env: 'Environment variables',
    commandHint: 'Allow it only if you added this server yourself. Rebox remembers your answer for this exact command.',
    foldersTitle: 'Share folders with the Files tools?',
    folders: 'The Files tools are about to get access to these folders, which were not picked in the folder dialog:',
    foldersHint: 'Allow it only if you added these folders yourself.',
    allow: 'Allow',
    cancel: 'Cancel',
  },
  ru: {
    commandTitle: 'Запустить MCP-сервер?',
    command:
      'Rebox собирается запустить эту программу как MCP-сервер. Она работает на вашем компьютере с вашими правами.',
    args: 'Аргументы',
    env: 'Переменные окружения',
    commandHint: 'Разрешайте, только если добавили этот сервер сами. Rebox запомнит ответ для этой команды.',
    foldersTitle: 'Открыть папки инструментам Files?',
    folders: 'Инструменты Files получат доступ к папкам, которые не были выбраны в окне выбора папки:',
    foldersHint: 'Разрешайте, только если добавили эти папки сами.',
    allow: 'Разрешить',
    cancel: 'Отмена',
  },
}

function texts() {
  let language = ''
  try {
    language = getSettings().language ?? ''
  } catch {
    // settings not readable: English
  }
  return language.startsWith('ru') ? TEXT.ru : TEXT.en
}

async function askInNativeDialog(question: TrustQuestion): Promise<boolean> {
  const t = texts()
  const detail =
    question.kind === 'command'
      ? [
          t.command,
          '',
          question.command,
          question.args.length ? `${t.args}: ${question.args.join(' ')}` : '',
          question.envKeys.length ? `${t.env}: ${question.envKeys.join(', ')}` : '',
          '',
          t.commandHint,
        ]
      : [t.folders, '', ...question.folders, '', t.foldersHint]
  const options = {
    type: 'warning' as const,
    title: 'Rebox',
    message: question.kind === 'command' ? t.commandTitle : t.foldersTitle,
    detail: detail.filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n'),
    buttons: [t.cancel, t.allow],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
  return response === 1
}

/** The servers and folders in the settings now: they ran before this check existed */
function fromSettings(): { commands: StdioParams[]; folders: string[] } {
  const mcp = getSettings().mcp
  const commands = (mcp?.servers ?? [])
    .map((s) => s.transport)
    .filter((t): t is Extract<typeof t, { type: 'stdio' }> => t?.type === 'stdio' && t.command !== FILES_SERVER_COMMAND)
  return { commands, folders: mcp?.fileAccess?.folders ?? [] }
}

let trust: McpTrust | null = null

export function getMcpTrust(): McpTrust {
  trust ??= new McpTrust(path.join(app.getPath('userData'), 'mcp-trust.json'), askInNativeDialog, fromSettings)
  return trust
}
