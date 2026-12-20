// @vitest-environment node
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileNameFor, NotesFolder } from './notes-folder'

let dir: string
let outside: string
let folder: NotesFolder

const put = async (rel: string, text: string, mtimeSec?: number) => {
  const abs = path.join(dir, rel)
  await mkdir(path.dirname(abs), { recursive: true })
  await writeFile(abs, text)
  if (mtimeSec) await utimes(abs, mtimeSec, mtimeSec)
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'notes-folder-'))
  outside = await mkdtemp(path.join(os.tmpdir(), 'notes-outside-'))
  folder = new NotesFolder(dir)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

describe('list', () => {
  it('lists note files newest first, with sub-folders, previews and #tags; nothing else', async () => {
    await put('old.md', 'Old #work', 1000)
    await put('#ai.txt', 'Ideas about #ai and #Work', 3000)
    await put('Projects/plan.md', '# Plan\n\ncode: `#nottag`', 2000)
    await put('.hidden.md', 'x')
    await put('.obsidian/config.md', 'x')
    await put('node_modules/a.md', 'x')
    await put('picture.png', 'x')
    await put('Projects/.plan.md.backup', 'x')
    const list = await folder.list()
    expect(list.notes.map((n) => n.id)).toEqual(['#ai.txt', 'Projects/plan.md', 'old.md'])
    expect(list.notes[0]).toMatchObject({ name: '#ai', folder: '', tags: ['ai', 'work'], more: false })
    expect(list.notes[1]).toMatchObject({ name: 'plan', folder: 'Projects' })
    expect(list.tags).toEqual([
      { tag: 'work', count: 2 },
      { tag: 'ai', count: 1 },
    ])
  })

  it('filters by words (name, folder, text) and by every chosen tag', async () => {
    await put('a.md', 'Борщ рецепт #еда', 3000)
    await put('Travel/b.md', 'Билеты #поездка #еда', 2000)
    await put('c.md', 'nothing', 1000)
    expect((await folder.list('борщ')).notes.map((n) => n.id)).toEqual(['a.md'])
    expect((await folder.list('travel')).notes.map((n) => n.id)).toEqual(['Travel/b.md'])
    expect((await folder.list('', ['еда'])).total).toBe(2)
    expect((await folder.list('', ['еда', 'поездка'])).notes.map((n) => n.id)).toEqual(['Travel/b.md'])
    expect((await folder.list('борщ', ['поездка'])).total).toBe(0)
  })

  it('cuts a long note in the preview and says there is more', async () => {
    await put('long.md', 'x'.repeat(10_000))
    const [note] = (await folder.list()).notes
    expect(note.preview).toHaveLength(3000)
    expect(note.more).toBe(true)
    expect((await folder.read('long.md')).text).toHaveLength(10_000)
  })

  it('does not follow links out of the folder', async () => {
    await writeFile(path.join(outside, 'secret.md'), 'secret')
    await mkdir(path.join(outside, 'dir'))
    await writeFile(path.join(outside, 'dir', 'inner.md'), 'inner')
    await symlink(path.join(outside, 'secret.md'), path.join(dir, 'link.md')).catch(() => undefined)
    await symlink(path.join(outside, 'dir'), path.join(dir, 'linked-dir')).catch(() => undefined)
    expect((await folder.list()).notes).toEqual([])
    await expect(folder.read('link.md')).rejects.toThrow()
    await expect(folder.read('linked-dir/inner.md')).rejects.toThrow()
  })
})

describe('paths', () => {
  it('refuses what is not a note inside the folder', async () => {
    await put('a.md', 'a')
    await writeFile(path.join(outside, 'x.md'), 'x')
    for (const id of [
      '../x.md',
      '/etc/passwd.md',
      'a/../../x.md',
      '',
      'a.png',
      '.a.md',
      'C:/a.md',
      'a\\b.md',
      'dir//a.md',
      'a.md\0',
    ] as unknown[]) {
      await expect(folder.read(id)).rejects.toThrow()
    }
    await expect(folder.read(42)).rejects.toThrow()
    await expect(folder.write('../x.md', 'y')).rejects.toThrow()
    expect(await readFile(path.join(outside, 'x.md'), 'utf8')).toBe('x')
  })
})

describe('write', () => {
  it('replaces the text and leaves no temporary file', async () => {
    await put('a.md', 'old', 1000)
    const before = (await folder.read('a.md')).mtimeMs
    const res = await folder.write('a.md', 'new text', before)
    expect(res.ok).toBe(true)
    expect(await readFile(path.join(dir, 'a.md'), 'utf8')).toBe('new text')
    expect(await readdir(dir)).toEqual(['a.md'])
  })

  it('refuses when the file changed since it was read, and writes with no expectation', async () => {
    await put('a.md', 'old', 1000)
    const read = await folder.read('a.md')
    await put('a.md', 'changed elsewhere', 5000)
    const res = await folder.write('a.md', 'mine', read.mtimeMs)
    expect(res).toMatchObject({ ok: false, conflict: true })
    expect(await readFile(path.join(dir, 'a.md'), 'utf8')).toBe('changed elsewhere')
    expect((await folder.write('a.md', 'forced')).ok).toBe(true)
    expect(await readFile(path.join(dir, 'a.md'), 'utf8')).toBe('forced')
  })
})

describe('create', () => {
  it('names the file after the first line and never overwrites', async () => {
    const a = await folder.create('# Борщ: рецепт #еда\n\nсвёкла')
    expect(a).toBe('Борщ рецепт.md')
    const b = await folder.create('Борщ рецепт\nещё один')
    expect(b).toBe('Борщ рецепт 2.md')
    expect(await readFile(path.join(dir, a), 'utf8')).toBe('# Борщ: рецепт #еда\n\nсвёкла\n')
    expect(await readFile(path.join(dir, b), 'utf8')).toBe('Борщ рецепт\nещё один\n')
  })

  it('uses a name it is given, with a dash and a number when that name is taken', async () => {
    expect(await folder.create('# План\n\nтекст', '', 'plan')).toBe('plan.md')
    expect(await folder.create('# План 2\n\nещё', '', 'plan')).toBe('plan-2.md')
    expect(await folder.create('# План 3', '', 'plan')).toBe('plan-3.md')
    expect(await readFile(path.join(dir, 'plan.md'), 'utf8')).toBe('# План\n\nтекст\n')
    // a name that is not safe is cleaned, an empty one falls back to the first line
    expect(await folder.create('x', '', '../evil')).toBe('evil.md')
    expect(await folder.create('Сам текст', '', '  ')).toBe('Сам текст.md')
  })

  it('writes inside a given sub-folder, and refuses to leave the folder', async () => {
    await mkdir(path.join(dir, 'Work'))
    expect(await folder.create('Plan', 'Work')).toBe('Work/Plan.md')
    await expect(folder.create('x', '../outside')).rejects.toThrow()
  })
})

describe('rename', () => {
  it('changes the title, keeps the folder and the extension, and returns the new id', async () => {
    await put('Work/plan.md', 'x')
    await put('#ai.txt', 'y')
    expect(await folder.rename('Work/plan.md', 'Roadmap 2027')).toBe('Work/Roadmap 2027.md')
    expect(await folder.rename('#ai.txt', 'ideas.txt')).toBe('ideas.txt')
    expect((await readdir(dir)).sort()).toEqual(['Work', 'ideas.txt'])
    expect(await folder.rename('ideas.txt', 'ideas')).toBe('ideas.txt')
  })

  it('never overwrites, and refuses names that leave the folder or hide the file', async () => {
    await put('a.md', 'a')
    await put('b.md', 'b')
    await expect(folder.rename('a.md', 'b')).rejects.toThrow(/already exists/)
    expect(await readFile(path.join(dir, 'b.md'), 'utf8')).toBe('b')
    expect(await folder.rename('a.md', '../../escape')).toBe('escape.md')
    await expect(folder.rename('escape.md', '   ')).rejects.toThrow()
    expect(await folder.rename('escape.md', '.hidden')).toBe('hidden.md')
    await expect(folder.rename('../x.md', 'y')).rejects.toThrow()
    expect((await readdir(dir)).sort()).toEqual(['b.md', 'hidden.md'])
  })

  it('allows a change of case of the same file', async () => {
    await put('note.md', 'a')
    expect(await folder.rename('note.md', 'Note')).toBe('Note.md')
    expect(await readdir(dir)).toEqual(['Note.md'])
  })
})

describe('remove', () => {
  it('hands the file to the trash function and nothing else', async () => {
    await put('a.md', 'a')
    const trashed: string[] = []
    await folder.remove('a.md', async (abs) => void trashed.push(abs))
    expect(trashed).toHaveLength(1)
    expect(path.basename(trashed[0])).toBe('a.md')
    await expect(folder.remove('../x.md', async () => undefined)).rejects.toThrow()
  })
})

describe('fileNameFor', () => {
  it('takes the first line without marks and tags, and is safe as a file name', () => {
    expect(fileNameFor('## Title with *marks* #tag')).toBe('Title with marks')
    expect(fileNameFor('a/b:c?d')).toBe('a b c d')
    expect(fileNameFor('...hidden')).toBe('hidden')
    expect(fileNameFor('\n\n  - first item')).toBe('first item')
    expect(fileNameFor('x'.repeat(100))).toHaveLength(60)
    expect(fileNameFor('#tag #other', new Date(2026, 0, 2, 3, 4))).toBe('Note 2026-01-02 03.04')
  })
})
