import { describe, expect, it } from 'vitest'
import { vscodeFolderUrl } from './open-folder'

describe('vscodeFolderUrl', () => {
  it('makes a link for a path of Linux and macOS, with spaces and non-latin letters escaped', () => {
    expect(vscodeFolderUrl('/home/me/my site')).toBe('vscode://file/home/me/my%20site')
    expect(vscodeFolderUrl('/Users/я/проект')).toBe(
      `vscode://file/Users/${encodeURIComponent('я')}/${encodeURIComponent('проект')}`
    )
  })

  it('makes a link for a Windows path', () => {
    expect(vscodeFolderUrl('C:\\Users\\me\\site')).toBe('vscode://file/C:/Users/me/site')
  })
})
