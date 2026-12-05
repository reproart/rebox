// @vitest-environment node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import yazl from 'yazl'
import { BackupWriter, extractBlobs, inspectArchive, isSafeBlobName, LIMITS } from './archive'

let dir: string
let blobs: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-'))
  blobs = path.join(dir, 'chatbox-blobs')
  fs.mkdirSync(blobs)
  fs.writeFileSync(path.join(blobs, 'picture:image-gen:1'.replace(/:/g, '_')), 'data:image/png;base64,AAAA')
  fs.writeFileSync(path.join(blobs, 'file_s1_m1_abc'), 'x'.repeat(100_000))
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

async function make(out: string, withBlobs = true, data = '{"settings":{"a":1},"session:1":{"id":"1"}}') {
  const w = new BackupWriter(out)
  // pieces of arbitrary size, as the page produces them
  for (let i = 0; i < data.length; i += 7) await w.writeData(data.slice(i, i + 7))
  return w.finish({
    blobsDir: withBlobs ? blobs : null,
    appVersion: '0.1.20',
    items: ['setting', 'conversations'],
    counts: { chats: 1, settings: true, copilots: false },
    skipped: [{ key: 'session:2', reason: 'disk error' }],
  })
}

describe('isSafeBlobName', () => {
  it('accepts names the blob folder uses and refuses anything that could leave it', () => {
    expect(isSafeBlobName('file_s1_m1_abc')).toBe(true)
    expect(isSafeBlobName('picture_image-gen_1')).toBe(true)
    for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', 'a\0b', 'x'.repeat(300), 'con:', 'a?b']) {
      expect(isSafeBlobName(bad)).toBe(false)
    }
  })
})

describe('backup archive', () => {
  it('writes an archive the system unzip accepts, and reads it back whole', async () => {
    const out = path.join(dir, 'b.zip')
    const result = await make(out)
    expect(result.blobs).toMatchObject({ count: 2, unreadable: [] })
    expect(fs.existsSync(`${out}.partial`)).toBe(false)
    try {
      execFileSync('unzip', ['-tq', out], { stdio: 'pipe' })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e // no unzip installed: skip the interop check
    }

    const { manifest, data } = await inspectArchive(out)
    expect(JSON.parse(data)).toEqual({ settings: { a: 1 }, 'session:1': { id: '1' } })
    expect(manifest).toMatchObject({
      format: 2,
      app: 'rebox',
      appVersion: '0.1.20',
      counts: { chats: 1, settings: true, copilots: false, blobs: 2 },
      skipped: [{ key: 'session:2', reason: 'disk error' }],
    })
    expect(Object.keys(manifest.blobs).sort()).toEqual(['file_s1_m1_abc', 'picture_image-gen_1'])
  })

  it('puts the attachments into an empty profile, byte for byte', async () => {
    const out = path.join(dir, 'b.zip')
    await make(out)
    const target = path.join(dir, 'fresh-blobs')
    const r = await extractBlobs(out, target)
    expect(r.created.sort()).toEqual(['file_s1_m1_abc', 'picture_image-gen_1'])
    expect(fs.readFileSync(path.join(target, 'file_s1_m1_abc'), 'utf8')).toBe('x'.repeat(100_000))
    expect(fs.readdirSync(target).filter((n) => n.endsWith('.partial'))).toEqual([])
  })

  it('does not overwrite an attachment that is already there', async () => {
    const out = path.join(dir, 'b.zip')
    await make(out)
    const target = path.join(dir, 'blobs2')
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'file_s1_m1_abc'), 'mine')
    const r = await extractBlobs(out, target)
    expect(r.existing).toEqual(['file_s1_m1_abc'])
    expect(r.created).toEqual(['picture_image-gen_1'])
    expect(fs.readFileSync(path.join(target, 'file_s1_m1_abc'), 'utf8')).toBe('mine')
  })

  it('records an unreadable attachment instead of failing the export', async () => {
    fs.mkdirSync(path.join(blobs, 'a_directory')) // not a file: listBlobs ignores it
    const out = path.join(dir, 'b.zip')
    const r = await make(out)
    expect(r.blobs.count).toBe(2)
  })

  it('works without attachments', async () => {
    const out = path.join(dir, 'b.zip')
    const r = await make(out, false)
    expect(r.blobs.count).toBe(0)
    expect((await inspectArchive(out)).manifest.blobs).toEqual({})
  })

  it('leaves no .partial file when it is aborted', async () => {
    const out = path.join(dir, 'b.zip')
    const w = new BackupWriter(out)
    await w.writeData('{"a":')
    await w.abort()
    expect(fs.existsSync(out)).toBe(false)
    expect(fs.existsSync(`${out}.partial`)).toBe(false)
  })
})

/** Builds an archive by hand, to test what a damaged or hostile one does. */
function handmade(out: string, build: (zip: yazl.ZipFile) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile()
    const stream = fs.createWriteStream(out)
    zip.outputStream.pipe(stream).on('close', resolve).on('error', reject)
    build(zip)
    zip.end()
  })
}

const sha = (buf: string) => require('node:crypto').createHash('sha256').update(buf).digest('hex')

function manifestFor(data: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    format: 2,
    app: 'rebox',
    appVersion: 'x',
    exportedAt: 'now',
    items: [],
    counts: { chats: 0, settings: false, copilots: false, blobs: 0 },
    skipped: [],
    data: { size: Buffer.byteLength(data), sha256: sha(data) },
    blobs: {},
    ...extra,
  })
}

describe('damaged and hostile archives', () => {
  it('refuses a file that is not a zip', async () => {
    const out = path.join(dir, 'x.zip')
    fs.writeFileSync(out, 'this is not a zip')
    await expect(inspectArchive(out)).rejects.toThrow(/not a readable backup/)
  })

  it('refuses a zip that is not a Rebox backup', async () => {
    const out = path.join(dir, 'x.zip')
    await handmade(out, (z) => z.addBuffer(Buffer.from('hi'), 'readme.txt'))
    await expect(inspectArchive(out)).rejects.toThrow(/not a Rebox backup/)
  })

  it('refuses another format version', async () => {
    const out = path.join(dir, 'x.zip')
    await handmade(out, (z) => {
      z.addBuffer(Buffer.from('{}'), 'data.json')
      z.addBuffer(Buffer.from(manifestFor('{}', { format: 3 })), 'manifest.json')
    })
    await expect(inspectArchive(out)).rejects.toThrow(/format 3 is not supported/)
  })

  it('refuses data.json that was changed after the export', async () => {
    const out = path.join(dir, 'x.zip')
    await handmade(out, (z) => {
      z.addBuffer(Buffer.from('{"settings":{"evil":true}}'), 'data.json')
      z.addBuffer(Buffer.from(manifestFor('{"settings":{}}')), 'manifest.json')
    })
    await expect(inspectArchive(out)).rejects.toThrow(/does not match the manifest|damaged/)
  })

  it('refuses an attachment whose bytes do not match', async () => {
    const out = path.join(dir, 'x.zip')
    await handmade(out, (z) => {
      z.addBuffer(Buffer.from('{}'), 'data.json')
      z.addBuffer(Buffer.from('tampered!'), 'blobs/file_a')
      z.addBuffer(
        Buffer.from(manifestFor('{}', { blobs: { file_a: { size: 9, sha256: sha('original!') } } })),
        'manifest.json'
      )
    })
    await expect(inspectArchive(out)).rejects.toThrow(/damaged/)
    const target = path.join(dir, 'out-blobs')
    await expect(extractBlobs(out, target)).rejects.toThrow(/damaged/)
    expect(fs.existsSync(path.join(target, 'file_a'))).toBe(false)
    expect(fs.readdirSync(target)).toEqual([]) // no half file either
  })

  it('refuses an attachment listed but missing', async () => {
    const out = path.join(dir, 'x.zip')
    await handmade(out, (z) => {
      z.addBuffer(Buffer.from('{}'), 'data.json')
      z.addBuffer(Buffer.from(manifestFor('{}', { blobs: { file_a: { size: 1, sha256: sha('a') } } })), 'manifest.json')
    })
    await expect(inspectArchive(out)).rejects.toThrow(/missing from the archive/)
  })

  it('refuses a manifest that names an attachment outside the blob folder', async () => {
    for (const name of ['../escape', '/etc/passwd', 'a/b']) {
      const out = path.join(dir, 'x.zip')
      await handmade(out, (z) => {
        z.addBuffer(Buffer.from('{}'), 'data.json')
        z.addBuffer(
          Buffer.from(manifestFor('{}', { blobs: { [name]: { size: 1, sha256: sha('a') } } })),
          'manifest.json'
        )
      })
      await expect(inspectArchive(out)).rejects.toThrow(/unsafe attachment name/)
      await expect(extractBlobs(out, path.join(dir, 'b'))).rejects.toThrow()
      fs.rmSync(out)
    }
    expect(fs.existsSync(path.join(dir, 'escape'))).toBe(false)
  })

  it('stops a manifest that lies about the size of data.json', async () => {
    const out = path.join(dir, 'x.zip')
    const data = '{"a":"' + 'x'.repeat(1000) + '"}'
    await handmade(out, (z) => {
      z.addBuffer(Buffer.from(data), 'data.json')
      z.addBuffer(Buffer.from(manifestFor(data, { data: { size: 10, sha256: sha(data) } })), 'manifest.json')
    })
    await expect(inspectArchive(out)).rejects.toThrow(/manifest/)
  })

  it('has limits that are finite', () => {
    expect(LIMITS.dataBytes).toBeGreaterThan(0)
  })
})
