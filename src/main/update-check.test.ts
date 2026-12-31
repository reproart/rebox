import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  compareVersions,
  downloadAsset,
  findUpdate,
  type GithubRelease,
  pickAsset,
  pickRelease,
  type UpdateAsset,
} from './update-check'

const ASSET_NAMES = [
  'rebox-0.1.6-amd64.deb',
  'rebox-0.1.6-arm64.AppImage',
  'rebox-0.1.6-arm64.deb',
  'rebox-0.1.6-mac-arm64.dmg',
  'rebox-0.1.6-mac-x64.dmg',
  'rebox-0.1.6-win-arm64-Setup.exe',
  'rebox-0.1.6-win-x64-Setup.exe',
  'rebox-0.1.6-x86_64.AppImage',
  'SHA256SUMS.txt',
]

function release(tag: string, extra: Partial<GithubRelease> = {}): GithubRelease {
  return {
    tag_name: tag,
    html_url: `https://github.com/reproart/rebox/releases/tag/${tag}`,
    body: `notes for ${tag}`,
    draft: false,
    prerelease: tag.includes('-'),
    assets: ASSET_NAMES.map((name) => ({
      name: name.replace('0.1.6', tag.replace(/^v/, '')),
      browser_download_url: `https://example.test/${name}`,
      size: 100,
      digest: `sha256:${'ab'.repeat(32)}`,
    })),
    ...extra,
  }
}

describe('compareVersions', () => {
  it('orders by semver, a pre-release before its release', () => {
    expect(compareVersions('0.1.6', '0.1.5')).toBeGreaterThan(0)
    expect(compareVersions('v0.1.5', '0.1.5')).toBe(0)
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0)
    expect(compareVersions('0.2.0-beta.1', '0.2.0')).toBeLessThan(0)
    expect(compareVersions('0.2.0-beta.2', '0.2.0-beta.10')).toBeLessThan(0)
    expect(compareVersions('0.2.0-beta.1', '0.1.9')).toBeGreaterThan(0)
    expect(compareVersions('0.2.0-alpha', '0.2.0-beta')).toBeLessThan(0)
    expect(compareVersions('nightly', '0.1.5')).toBe(0)
  })
})

describe('pickRelease', () => {
  const releases = [release('v0.2.0-beta.1'), release('v0.1.6'), release('v0.1.5'), release('v0.1.7', { draft: true })]

  it('takes the newest stable release above the current one', () => {
    expect(pickRelease(releases, '0.1.5', false)?.tag_name).toBe('v0.1.6')
    expect(pickRelease(releases, '0.1.6', false)).toBeNull()
  })

  it('offers pre-releases only with beta updates on', () => {
    expect(pickRelease(releases, '0.1.6', true)?.tag_name).toBe('v0.2.0-beta.1')
  })

  it('never offers drafts or older versions', () => {
    expect(pickRelease(releases, '0.3.0', true)).toBeNull()
  })
})

describe('pickAsset', () => {
  const assets = release('v0.1.6').assets
  it.each([
    ['deb', 'arm64', 'rebox-0.1.6-arm64.deb'],
    ['deb', 'x64', 'rebox-0.1.6-amd64.deb'],
    ['appimage', 'x64', 'rebox-0.1.6-x86_64.AppImage'],
    ['appimage', 'arm64', 'rebox-0.1.6-arm64.AppImage'],
    ['dmg', 'arm64', 'rebox-0.1.6-mac-arm64.dmg'],
    ['dmg', 'x64', 'rebox-0.1.6-mac-x64.dmg'],
    ['nsis', 'x64', 'rebox-0.1.6-win-x64-Setup.exe'],
    ['nsis', 'arm64', 'rebox-0.1.6-win-arm64-Setup.exe'],
  ] as const)('%s %s → %s', (kind, arch, expected) => {
    expect(pickAsset(assets, kind, arch)?.name).toBe(expected)
  })

  it('returns nothing for an architecture without a build', () => {
    expect(pickAsset(assets, 'deb', 'ia32')).toBeUndefined()
  })
})

describe('findUpdate', () => {
  it('offers no download for a build without a checksum, and says why', () => {
    for (const digest of [undefined, null, '', 'sha512:ab', 'sha256:', 'sha256:short']) {
      const bare = release('v0.1.6')
      bare.assets = bare.assets.map((a) => ({ ...a, digest }))
      const info = findUpdate([bare], '0.0.1', { beta: false, kind: 'deb', arch: 'arm64' })
      expect(info?.asset, String(digest)).toBeUndefined()
      expect(info?.unverified, String(digest)).toBe(true)
      expect(info?.releaseUrl).toBe(bare.html_url)
    }
  })

  it('describes the release and the asset with its sha256', () => {
    expect(findUpdate([release('v0.1.6')], '0.1.5', { beta: false, kind: 'deb', arch: 'arm64' })).toEqual({
      version: '0.1.6',
      releaseUrl: 'https://github.com/reproart/rebox/releases/tag/v0.1.6',
      notes: 'notes for v0.1.6',
      asset: {
        name: 'rebox-0.1.6-arm64.deb',
        url: 'https://example.test/rebox-0.1.6-arm64.deb',
        size: 100,
        sha256: 'ab'.repeat(32),
      },
    })
  })
})

describe('downloadAsset', () => {
  let dir: string
  const content = new TextEncoder().encode('new rebox build '.repeat(1000))
  const sha256 = createHash('sha256').update(content).digest('hex')
  const asset = (extra: Partial<UpdateAsset> = {}): UpdateAsset => ({
    name: 'rebox.deb',
    url: 'https://example.test/rebox.deb',
    size: content.length,
    sha256,
    ...extra,
  })
  const fetchOk = vi.fn(
    async () =>
      new Response(new Uint8Array(content), { status: 200, headers: { 'content-length': String(content.length) } })
  )

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'rebox-update-'))
    fetchOk.mockClear()
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('writes the file, reports progress up to 100%, and leaves no .part', async () => {
    const dest = path.join(dir, 'rebox.deb')
    const progress: number[] = []
    await downloadAsset(fetchOk, asset(), dest, (p) => progress.push(p.percent))
    expect(new Uint8Array(await readFile(dest))).toEqual(content)
    expect(progress.at(-1)).toBe(100)
    await expect(stat(`${dest}.part`)).rejects.toThrow()
  })

  it('rejects a corrupted download and removes the partial file', async () => {
    const dest = path.join(dir, 'rebox.deb')
    await expect(downloadAsset(fetchOk, asset({ sha256: '00'.repeat(32) }), dest, () => {})).rejects.toThrow(
      /sha256 mismatch/
    )
    await expect(stat(dest)).rejects.toThrow()
    await expect(stat(`${dest}.part`)).rejects.toThrow()
  })

  it('rejects a truncated download', async () => {
    await expect(
      downloadAsset(fetchOk, asset({ size: content.length + 1 }), path.join(dir, 'x'), () => {})
    ).rejects.toThrow(/incomplete/)
  })

  it('reuses an already downloaded file with the right checksum', async () => {
    const dest = path.join(dir, 'rebox.deb')
    await writeFile(dest, new Uint8Array(content))
    await downloadAsset(fetchOk, asset(), dest, () => {})
    expect(fetchOk).not.toHaveBeenCalled()
  })

  it('fails on an HTTP error', async () => {
    const fetch404 = async () => new Response('nope', { status: 404 })
    await expect(downloadAsset(fetch404, asset(), path.join(dir, 'x'), () => {})).rejects.toThrow(/HTTP 404/)
  })
})
