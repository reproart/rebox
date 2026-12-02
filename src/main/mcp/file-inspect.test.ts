import { describe, expect, it } from 'vitest'
import { detectKind, extensionMismatch } from './file-inspect'

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)))

describe('detectKind', () => {
  it.each([
    [bytes('%PDF-1.7\n'), 'PDF'],
    [bytes([0x89], 'PNG\r\n'), 'PNG image'],
    [bytes([0xff, 0xd8, 0xff, 0xe0]), 'JPEG image'],
    [bytes('PK', [3, 4], 'xxxx'), 'ZIP archive'],
    [bytes('bplist00', [0xd1]), 'binary property list'],
    [bytes('SQLite format 3', [0]), 'SQLite database'],
    [bytes([0x7f], 'ELF', [2, 1]), 'ELF executable'],
    [bytes([0xcf, 0xfa, 0xed, 0xfe]), 'Mach-O executable'],
    [bytes([0xef, 0xbb, 0xbf], '  <!DOCTYPE html><html>'), 'HTML'],
    [bytes('<?xml version="1.0"?><plist>'), 'XML'],
    [bytes('hello, world\n'), 'text'],
    [bytes([1, 0, 2]), 'binary data'],
    [new Uint8Array(), 'empty'],
  ])('%#: %s', (b, kind) => {
    expect(detectKind(b)).toBe(kind)
  })
})

describe('extensionMismatch', () => {
  it('warns only when the content contradicts the extension', () => {
    expect(extensionMismatch('a/report.pdf', 'HTML')).toBe('the extension says .pdf, but the content is HTML')
    expect(extensionMismatch('a/report.pdf', 'PDF')).toBeNull()
    expect(extensionMismatch('book.docx', 'ZIP archive')).toBeNull()
    expect(extensionMismatch('Info.plist', 'binary property list')).toBeNull()
    expect(extensionMismatch('notes.txt', 'binary data')).toBeNull()
    expect(extensionMismatch('empty.pdf', 'empty')).toBeNull()
  })
})
