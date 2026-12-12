import { describe, expect, it } from 'vitest'
import { folderLabel, RECENT_FOLDERS_MAX, rememberFolder } from './mcp-files'

describe('rememberFolder', () => {
  it('puts the folder first and does not repeat it', () => {
    expect(rememberFolder(undefined, '/a')).toEqual(['/a'])
    expect(rememberFolder(['/a', '/b'], '/b')).toEqual(['/b', '/a'])
  })

  it('keeps only the newest ones', () => {
    let recent: string[] | undefined
    for (let i = 0; i < RECENT_FOLDERS_MAX + 3; i++) recent = rememberFolder(recent, `/f${i}`)
    expect(recent).toHaveLength(RECENT_FOLDERS_MAX)
    expect(recent?.[0]).toBe(`/f${RECENT_FOLDERS_MAX + 2}`)
  })
})

describe('folderLabel', () => {
  it('is the last part of a path of any system', () => {
    expect(folderLabel('/home/me/Documents/site')).toBe('site')
    expect(folderLabel('C:\\Users\\me\\Docs\\site\\')).toBe('site')
    expect(folderLabel('/')).toBe('/')
  })
})
