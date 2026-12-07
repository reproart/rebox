import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// The settings open in two places: as pages (file routes under routes/settings) and as a window
// (modals/Settings.tsx, with its own hand-written router). A page that is in the menu but not in
// the window's router shows "Not Found" there; this test catches that.

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, file), 'utf8')

describe('settings window router', () => {
  const menu = read('../routes/settings/route.tsx')
  const modal = read('./Settings.tsx')
  const keys = [...menu.matchAll(/key: '([a-z-]+)'/g)].map((m) => m[1])

  it('reads the menu items', () => {
    expect(keys).toContain('chat')
    expect(keys).toContain('telegram')
  })

  it.each(keys)('has a route for the menu item "%s"', (key) => {
    expect(modal).toContain(`path: '/settings/${key}'`)
  })
})
