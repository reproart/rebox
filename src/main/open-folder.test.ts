import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, shell: {} }))
vi.mock('./store-node', () => ({ getSettings: () => ({}) }))

const { isSharedFolder } = await import('./open-folder')

describe('isSharedFolder', () => {
  const shared = ['/home/me/site', '/home/me/notes/']

  it('accepts a shared folder, however its path is written', () => {
    expect(isSharedFolder('/home/me/site', shared)).toBe(true)
    expect(isSharedFolder('/home/me/notes', shared)).toBe(true)
    expect(isSharedFolder('/home/me/site/../site', shared)).toBe(true)
  })

  it('refuses anything else: other folders, folders inside, relative paths, not a string', () => {
    expect(isSharedFolder('/home/me', shared)).toBe(false)
    expect(isSharedFolder('/home/me/site/src', shared)).toBe(false)
    expect(isSharedFolder('/home/me/.ssh', shared)).toBe(false)
    expect(isSharedFolder('site', shared)).toBe(false)
    expect(isSharedFolder('', shared)).toBe(false)
    expect(isSharedFolder(42, shared)).toBe(false)
    expect(isSharedFolder('/home/me/site', [])).toBe(false)
  })
})
