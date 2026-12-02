import path from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { FILES_SERVER_COMMAND } from '../../shared/mcp-files'
import { SHELL_SERVER_COMMAND } from '../../shared/mcp-shell'
import { getSettings } from '../store-node'
import { McpTrust, type StdioParams, type TrustQuestion } from './mcp-trust'
import type { ShellRun } from './shell-server'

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
    writeTitle: 'Let the Files tools change files?',
    write:
      'The model will be able to create, edit and move files in these folders. Each change still asks you and can be reverted.',
    shellTitle: 'Turn on the Shell tools?',
    shell:
      'The model will be able to run shell commands and Python on this computer with your rights. Each run is shown to you first in a window like this one.',
    runTitle: 'Run this command?',
    runPythonTitle: 'Run this Python code?',
    runIn: 'Folder',
    run: 'Run',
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
    writeTitle: 'Разрешить инструментам Files менять файлы?',
    write:
      'Модель сможет создавать, править и перемещать файлы в этих папках. Каждое изменение по-прежнему спрашивает вас, и его можно откатить.',
    shellTitle: 'Включить инструменты Shell?',
    shell:
      'Модель сможет запускать команды оболочки и Python на этом компьютере с вашими правами. Каждый запуск сначала показывается вам в таком окне.',
    runTitle: 'Выполнить команду?',
    runPythonTitle: 'Выполнить код на Python?',
    runIn: 'Папка',
    run: 'Выполнить',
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

async function showQuestion(message: string, detail: string, allowLabel: string): Promise<boolean> {
  const t = texts()
  const options = {
    type: 'warning' as const,
    title: 'Rebox',
    message,
    detail,
    buttons: [t.cancel, allowLabel],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
  return response === 1
}

const MAX_SHOWN_CHARS = 3000

/** Asks before each Shell run, in a native dialog the page can't click */
export function askToRun(run: ShellRun): Promise<boolean> {
  const t = texts()
  const code = run.text.length > MAX_SHOWN_CHARS ? `${run.text.slice(0, MAX_SHOWN_CHARS)}\n…` : run.text
  return showQuestion(run.kind === 'python' ? t.runPythonTitle : t.runTitle, `${t.runIn}: ${run.cwd}\n\n${code}`, t.run)
}

async function askInNativeDialog(question: TrustQuestion): Promise<boolean> {
  const t = texts()
  if (question.kind === 'command' && question.command === SHELL_SERVER_COMMAND) {
    return showQuestion(t.shellTitle, t.shell, t.allow)
  }
  if (question.kind === 'write') {
    return showQuestion(t.writeTitle, [t.write, '', ...question.folders].join('\n'), t.allow)
  }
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
  return showQuestion(
    question.kind === 'command' ? t.commandTitle : t.foldersTitle,
    detail.filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n'),
    t.allow
  )
}

/** The servers and folders in the settings now: they ran before this check existed */
function fromSettings(): { commands: StdioParams[]; folders: string[]; writeFolders: string[] } {
  const mcp = getSettings().mcp
  const commands = (mcp?.servers ?? [])
    .map((s) => s.transport)
    .filter((t): t is Extract<typeof t, { type: 'stdio' }> => t?.type === 'stdio' && t.command !== FILES_SERVER_COMMAND)
  const folders = mcp?.fileAccess?.folders ?? []
  return { commands, folders, writeFolders: mcp?.fileAccess?.allowWrite ? folders : [] }
}

let trust: McpTrust | null = null

export function getMcpTrust(): McpTrust {
  trust ??= new McpTrust(path.join(app.getPath('userData'), 'mcp-trust.json'), askInNativeDialog, fromSettings)
  return trust
}
