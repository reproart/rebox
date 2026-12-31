import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/** Documents of a day: they describe the code as it was, and their links are left alone */
const DATED = new Set(['review-2026-12-01.md'])

const root = path.resolve(__dirname, '../..')

function markdownFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return markdownFiles(full)
    return entry.name.endsWith('.md') && !DATED.has(entry.name) ? [full] : []
  })
}

describe('documents', () => {
  it('link only to files that exist, so that a moved file does not leave them behind', () => {
    const files = [path.join(root, 'README.md'), path.join(root, 'TODO.md'), ...markdownFiles(path.join(root, 'docs'))]
    const broken = files.flatMap((file) =>
      [...fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)\s#]+)/g)]
        .map((m) => m[1])
        .filter((target) => !/^[a-z]+:/i.test(target) && !fs.existsSync(path.resolve(path.dirname(file), target)))
        .map((target) => `${path.relative(root, file)} → ${target}`)
    )
    expect(broken).toEqual([])
  })
})
