// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn() } }))

import { folderOf, guardFiles, isInside } from './file-guard'

/** A session with the guard: whether each request is refused */
function guarded() {
  let handler: (d: object, cb: (r: { cancel: boolean }) => void) => void = () => undefined
  const onBeforeRequest = vi.fn((_filter: unknown, h: typeof handler) => {
    handler = h
  })
  guardFiles({ webRequest: { onBeforeRequest } } as never)
  const refused = (url: string, resourceType = 'xhr') => {
    const answer = vi.fn()
    handler({ url, resourceType }, answer)
    return answer.mock.calls[0][0].cancel as boolean
  }
  return { refused, onBeforeRequest }
}

describe('the files the window may load', () => {
  const pages = {
    linux: 'file:///opt/Rebox/resources/app.asar/dist/renderer/index.html',
    windows:
      'file:///C:/Users/%D0%98%D0%BC%D1%8F/AppData/Local/Programs/Rebox/resources/app.asar/dist/renderer/index.html',
    mac: 'file:///Applications/Rebox.app/Contents/Resources/app.asar/dist/renderer/index.html',
    'a % in a name': 'file:///home/x/100%/app/resources/app.asar/dist/renderer/index.html',
    'a network folder': 'file://server/share/Rebox/resources/app.asar/dist/renderer/index.html',
  }
  for (const [name, page] of Object.entries(pages)) {
    it(`are those of its page: ${name}`, () => {
      const { refused } = guarded()
      expect(refused(page, 'mainFrame')).toBe(false)
      for (const own of ['assets/index-1a.js', 'fonts/Inter.woff2?v=1', './index.html#/session/1'])
        expect(refused(new URL(own, page).href), own).toBe(false)
      for (const other of [
        '../main/main.js',
        '%2e%2e/main/main.js',
        '..\\main\\main.js',
        '../renderer-other/x.js',
        '/etc/passwd',
        'file://other/share/x',
      ])
        expect(refused(new URL(other, page).href), other).toBe(true)
      for (const hidden of ['..%2f..%2fsecret', '..%5csecret', 'a%00b'])
        expect(refused(folderOf(page) + hidden), hidden).toBe(true)
      // a second page does not move the folder
      expect(refused('file:///tmp/evil/index.html', 'mainFrame')).toBe(true)
      expect(refused('file:///tmp/evil/x.js')).toBe(true)
      expect(refused(page, 'mainFrame')).toBe(false)
    })
  }
  it('are none when the page did not come from a file, as in development', () => {
    expect(guarded().refused('file:///etc/passwd')).toBe(true)
  })
  it('leave the web alone', () => {
    expect(guarded().onBeforeRequest.mock.calls[0][0]).toEqual({ urls: ['file:///*', 'file://*/*'] })
    expect(isInside('https://example.com/a', 'https://example.com/')).toBe(false)
    expect(isInside('not an address', 'file:///opt/')).toBe(false)
  })
})
