import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { DOCS_SERVER_COMMAND } from '../../shared/mcp-docs'
import { FILES_SERVER_COMMAND } from '../../shared/mcp-files'
import { SHELL_SERVER_COMMAND } from '../../shared/mcp-shell'
import { getSettings } from '../store-node'
import { McpTrust, type StdioParams, type TrustQuestion } from './mcp-trust'
import type { Decision, SystemScriptAsk } from '../skill-system-script'
import type { ShellRun } from './shell-server'
import { BRAND } from '../../shared/brand'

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
    runAlways: 'Run without asking',
    autoRunTitle: 'Run Shell commands without asking?',
    autoRun:
      'From now on the model will run commands and Python on this computer without showing them to you first. You can turn the questions back on in Settings → Tools (MCP) → Shell.',
    allow: 'Allow',
    cancel: 'Cancel',
    scriptTitle: 'Run this script?',
    scriptWarning:
      'It runs on this computer with your rights: it can read and change any file you can and use the network, whatever folder it starts in. Allow it only if you have read it and trust it.',
    scriptArgs: 'Arguments',
    scriptNewFolder: 'a new empty folder (deleted afterwards)',
    scriptFrom: 'From',
    scriptMore: 'more characters. The whole script is in the copilot editor',
    scriptOnce: 'Run once',
    scriptAlways: 'Always allow this exact script',
    scriptAlwaysHint: 'Always allow remembers this exact text. If the script changes, you are asked again.',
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
    runAlways: 'Выполнять без вопросов',
    autoRunTitle: 'Выполнять команды Shell без вопросов?',
    autoRun:
      'С этого момента модель будет запускать команды и Python на этом компьютере, не показывая их вам. Вопросы можно снова включить в Settings → Tools (MCP) → Shell.',
    allow: 'Разрешить',
    cancel: 'Отмена',
    scriptTitle: 'Запустить этот скрипт?',
    scriptWarning:
      'Он выполняется на этом компьютере с вашими правами: может читать и менять любые файлы, доступные вам, и пользоваться сетью, в какой бы папке ни стартовал. Разрешайте, только если прочитали его и доверяете.',
    scriptArgs: 'Аргументы',
    scriptNewFolder: 'новая пустая папка (потом удаляется)',
    scriptFrom: 'От',
    scriptMore: 'символов ещё. Весь скрипт в редакторе Copilot',
    scriptOnce: 'Запустить один раз',
    scriptAlways: 'Всегда разрешать именно этот скрипт',
    scriptAlwaysHint: '«Всегда» запоминает именно этот текст. Если скрипт изменится, вас спросят снова.',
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

/** A native question; resolves with the index of the button (0 is Cancel) */
async function showButtons(message: string, detail: string, buttons: string[]): Promise<number> {
  const options = {
    type: 'warning' as const,
    title: BRAND.name,
    message,
    detail,
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
  return response
}

export function isRussianUi(): boolean {
  return texts() === TEXT.ru
}

export async function showQuestion(message: string, detail: string, allowLabel: string): Promise<boolean> {
  return (await showButtons(message, detail, [texts().cancel, allowLabel])) === 1
}

const MAX_SHOWN_CHARS = 3000

/**
 * Asks before each Shell run, in a native dialog the page can't click. "Run without asking" turns
 * the questions off (kept in the trust file, which only main writes).
 */
export async function askToRun(run: ShellRun): Promise<boolean> {
  if (getMcpTrust().shellAutoRun) return true
  const t = texts()
  const code = run.text.length > MAX_SHOWN_CHARS ? `${run.text.slice(0, MAX_SHOWN_CHARS)}\n…` : run.text
  const answer = await showButtons(
    run.kind === 'python' ? t.runPythonTitle : t.runTitle,
    `${t.runIn}: ${run.cwd}\n\n${code}`,
    [t.cancel, t.run, t.runAlways]
  )
  if (answer === 2) getMcpTrust().setShellAutoRun(true)
  return answer === 1 || answer === 2
}

const MAX_SCRIPT_SHOWN = 4000
const MAX_ARGS_SHOWN = 600

/**
 * Asks before a system script of a copilot's skill runs (see skill-system-script.ts), in a native dialog the page
 * can't click: the whole script (as far as a dialog can show it), where it runs, the arguments, and what "always"
 * means. The fingerprint's start lets the user tell this exact text from another.
 */
export async function askToRunSkillScript(ask: SystemScriptAsk): Promise<Decision> {
  const t = texts()
  const code =
    ask.code.length > MAX_SCRIPT_SHOWN
      ? `${ask.code.slice(0, MAX_SCRIPT_SHOWN)}\n… (${ask.code.length - MAX_SCRIPT_SHOWN} ${t.scriptMore})`
      : ask.code
  const args = ask.args.length > MAX_ARGS_SHOWN ? `${ask.args.slice(0, MAX_ARGS_SHOWN)}…` : ask.args
  const label = (value: string) => value.replace(/\s+/g, ' ').slice(0, 80)
  const detail = [
    `${ask.copilot ? `${t.scriptFrom}: ${label(ask.copilot)} · ` : ''}${label(ask.skill)} / ${label(ask.script)} (${ask.runtime})`,
    t.scriptWarning,
    '',
    `${t.runIn}: ${ask.folder ?? t.scriptNewFolder}`,
    `${t.scriptArgs}: ${args}`,
    `SHA-256: ${ask.hash.slice(0, 16)}`,
    '',
    code,
    '',
    t.scriptAlwaysHint,
  ].join('\n')
  const answer = await showButtons(t.scriptTitle, detail, [t.cancel, t.scriptOnce, t.scriptAlways])
  return answer === 2 ? 'always' : answer === 1 ? 'once' : 'deny'
}

/** Settings → Tools (MCP) → Shell: asking again is one click; not asking needs a native confirmation */
export function registerShellAutoRunHandlers() {
  ipcMain.handle('shell:get-auto-run', () => getMcpTrust().shellAutoRun)
  ipcMain.handle('shell:set-auto-run', async (_event, on: unknown) => {
    if (on !== true) {
      getMcpTrust().setShellAutoRun(false)
      return false
    }
    if (getMcpTrust().shellAutoRun) return true
    const t = texts()
    const allowed = await showQuestion(t.autoRunTitle, t.autoRun, t.allow)
    if (allowed) getMcpTrust().setShellAutoRun(true)
    return getMcpTrust().shellAutoRun
  })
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
    .filter(
      (t): t is Extract<typeof t, { type: 'stdio' }> =>
        t?.type === 'stdio' && t.command !== FILES_SERVER_COMMAND && t.command !== DOCS_SERVER_COMMAND
    )
  const folders = mcp?.fileAccess?.folders ?? []
  return { commands, folders, writeFolders: mcp?.fileAccess?.allowWrite ? folders : [] }
}

let trust: McpTrust | null = null

export function getMcpTrust(): McpTrust {
  trust ??= new McpTrust(path.join(app.getPath('userData'), 'mcp-trust.json'), askInNativeDialog, fromSettings)
  return trust
}
