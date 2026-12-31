import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { RELEASES_API_URL } from '../shared/brand'

/**
 * Update check against GitHub Releases: pure helpers without Electron (see app-updater.ts).
 * Asset names follow artifactName in electron-builder.yml:
 *   rebox-0.1.5-arm64.deb, rebox-0.1.5-amd64.deb, rebox-0.1.5-x86_64.AppImage,
 *   rebox-0.1.5-mac-arm64.dmg, rebox-0.1.5-win-x64-Setup.exe
 */

export const RELEASES_API = RELEASES_API_URL

export interface GithubAsset {
  name: string
  browser_download_url: string
  size: number
  /** "sha256:<hex>"; GitHub fills it for assets uploaded since mid-2025 */
  digest?: string | null
}

export interface GithubRelease {
  tag_name: string
  html_url: string
  body?: string | null
  draft: boolean
  prerelease: boolean
  published_at?: string | null
  assets: GithubAsset[]
}

/** How this copy of Rebox was installed, which decides the asset to download */
export type PackageKind = 'deb' | 'appimage' | 'dmg' | 'nsis'

export interface UpdateAsset {
  name: string
  url: string
  size: number
  /** what the download must match; a file GitHub gives no checksum for is never an asset to install */
  sha256: string
}

export interface UpdateInfo {
  version: string
  releaseUrl: string
  notes: string
  asset?: UpdateAsset
  /** there is a build for this computer, but without a checksum: only the release page is offered */
  unverified?: boolean
}

function parseVersion(v: string) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim())
  if (!m) return null
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
}

/** Semver order: >0 when a is newer, <0 when older, 0 when equal or not comparable. A pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i]
  }
  if (!pa.pre.length || !pb.pre.length) return pb.pre.length - pa.pre.length
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum && Number(x) !== Number(y)) return Number(x) - Number(y)
    if (xNum !== yNum) return xNum ? -1 : 1
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/** The newest published release above `current`; pre-releases only with `beta`. */
export function pickRelease(releases: GithubRelease[], current: string, beta: boolean): GithubRelease | null {
  let best: GithubRelease | null = null
  for (const r of releases) {
    if (r.draft || (r.prerelease && !beta) || !parseVersion(r.tag_name)) continue
    if (compareVersions(r.tag_name, current) <= 0) continue
    if (!best || compareVersions(r.tag_name, best.tag_name) > 0) best = r
  }
  return best
}

const ARCH_NAMES: Record<string, string[]> = {
  x64: ['x64', 'amd64', 'x86_64'],
  arm64: ['arm64', 'aarch64'],
}
const KIND_SUFFIX: Record<PackageKind, string> = {
  deb: '.deb',
  appimage: '.AppImage',
  dmg: '.dmg',
  nsis: '-Setup.exe',
}

/** The release asset for this package kind and CPU architecture. */
export function pickAsset(assets: GithubAsset[], kind: PackageKind, arch: string): GithubAsset | undefined {
  const suffix = KIND_SUFFIX[kind]
  const archNames = ARCH_NAMES[arch] ?? [arch]
  return assets.find(
    (a) => a.name.endsWith(suffix) && archNames.some((n) => a.name.slice(0, -suffix.length).endsWith(`-${n}`))
  )
}

export function findUpdate(
  releases: GithubRelease[],
  current: string,
  opts: { beta: boolean; kind: PackageKind; arch: string }
): UpdateInfo | null {
  const release = pickRelease(releases, current, opts.beta)
  if (!release) return null
  const asset = pickAsset(release.assets ?? [], opts.kind, opts.arch)
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? '')?.[1].toLowerCase()
  return {
    version: release.tag_name.replace(/^v/, ''),
    releaseUrl: release.html_url,
    notes: release.body ?? '',
    ...(asset && sha256
      ? { asset: { name: asset.name, url: asset.browser_download_url, size: asset.size, sha256 } }
      : {}),
    ...(asset && !sha256 ? { unverified: true } : {}),
  }
}

export interface DownloadProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export async function fileSha256(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Uint8Array)
  return hash.digest('hex')
}

/**
 * Downloads the asset to `dest` through `dest.part`, checking size and sha256.
 * A file already at `dest` with the right checksum is reused.
 */
export async function downloadAsset(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
  asset: UpdateAsset,
  dest: string,
  onProgress: (p: DownloadProgress) => void,
  init?: RequestInit
): Promise<void> {
  if ((await fileSha256(dest).catch(() => null)) === asset.sha256) {
    onProgress({ percent: 100, transferred: asset.size, total: asset.size, bytesPerSecond: 0 })
    return
  }
  const res = await fetchFn(asset.url, init)
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || asset.size
  const part = `${dest}.part`
  const out = createWriteStream(part)
  const hash = createHash('sha256')
  const started = Date.now()
  let transferred = 0
  let lastPercent = -1
  try {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      hash.update(value)
      if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve))
      transferred += value.length
      const percent = total ? Math.min(100, Math.floor((transferred / total) * 100)) : 0
      if (percent !== lastPercent) {
        lastPercent = percent
        onProgress({
          percent,
          transferred,
          total,
          bytesPerSecond: (transferred * 1000) / Math.max(1, Date.now() - started),
        })
      }
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())))
    if (asset.size && transferred !== asset.size) {
      throw new Error(`Download incomplete: got ${transferred} of ${asset.size} bytes`)
    }
    if (hash.digest('hex') !== asset.sha256) {
      throw new Error('Downloaded file is corrupted (sha256 mismatch)')
    }
  } catch (e) {
    out.destroy()
    await rm(part, { force: true })
    throw e
  }
  await rename(part, dest)
}
