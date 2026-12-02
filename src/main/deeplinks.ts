import type { BrowserWindow } from 'electron'
import log from 'electron-log/main'

export function handleDeepLink(mainWindow: BrowserWindow, link: string) {
  const normalizedLink = link.replace(/^rebox-dev:\/\//, 'rebox://')
  const url = new URL(normalizedLink)

  // Rebox: the query can carry a provider config or an MCP server config with keys, so it stays out of the log
  log.info('🔗 Parsed URL:', { hostname: url.hostname, pathname: url.pathname })

  // handle `rebox://mcp/install?server=`
  if (url.hostname === 'mcp' && url.pathname === '/install') {
    const encodedConfig = url.searchParams.get('server') || ''
    mainWindow.webContents.send('navigate-to', `/settings/mcp?install=${encodeURIComponent(encodedConfig)}`)
  }

  // handle `rebox://provider/import?config=`
  if (url.hostname === 'provider' && url.pathname === '/import') {
    const encodedConfig = url.searchParams.get('config') || ''
    mainWindow.webContents.send('navigate-to', `/settings/provider?import=${encodeURIComponent(encodedConfig)}`)
  }

  // handle `rebox://auth/callback?ticket_id=xxx&status=success`
  // // 不需要，实际跳回到 app 后业务hooks useLogin 会处理后续动作
  // if (url.hostname === 'auth' && url.pathname === '/callback') {
  //   const ticketId = url.searchParams.get('ticket_id') || ''
  //   const status = url.searchParams.get('status') || ''
  //   log.info('✅ Auth callback received:', { ticketId, status })
  //   mainWindow.webContents.send('navigate-to', `/settings/provider/chatbox-ai?ticket_id=${ticketId}&status=${status}`)
  // }
}
