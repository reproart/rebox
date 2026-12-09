/**
 * afterPack hook for electron-builder (Rebox).
 *
 * 1. Runs the upstream libsql patch.
 * 2. Removes @libsql native binaries for other platforms/architectures.
 *    pnpm installs all of them (see supportedArchitectures in pnpm-workspace.yaml) so that
 *    cross-builds work, but each package only needs its own (~10 MB each).
 * 3. The same for sherpa-onnx (voice input): one package per platform/architecture, 25-37 MB each.
 */
const fs = require('fs')
const path = require('path')
const patchLibsql = require('./patch-libsql.cjs').default

const ARCH = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }

function findResourcesDirs(appOutDir) {
  const dirs = []
  const direct = path.join(appOutDir, 'resources')
  if (fs.existsSync(direct)) dirs.push(direct)
  for (const entry of fs.existsSync(appOutDir) ? fs.readdirSync(appOutDir) : []) {
    if (entry.endsWith('.app')) {
      const macRes = path.join(appOutDir, entry, 'Contents', 'Resources')
      if (fs.existsSync(macRes)) dirs.push(macRes)
    }
  }
  return dirs
}

function pruneLibsql(context) {
  const platform = context.electronPlatformName // darwin | linux | win32
  const arch = ARCH[context.arch] || process.arch
  const keep = (name) => {
    const m = name.match(/^(darwin|linux|win32)-([a-z0-9]+)/)
    if (!m) return true // not a platform package (client, core, hrana-client, ...)
    if (m[1] !== platform) return false
    if (platform === 'linux' && name.includes('musl')) return false // deb/AppImage target glibc
    return arch === 'universal' ? true : m[2] === arch
  }
  let removed = 0
  for (const res of findResourcesDirs(context.appOutDir)) {
    const dir = path.join(res, 'app.asar.unpacked', 'node_modules', '@libsql')
    if (!fs.existsSync(dir)) continue
    for (const name of fs.readdirSync(dir)) {
      if (!keep(name)) {
        fs.rmSync(path.join(dir, name), { recursive: true, force: true })
        removed++
      }
    }
    console.log(`[after-pack] @libsql for ${platform}/${arch}: kept ${fs.readdirSync(dir).join(', ')} (removed ${removed})`)
  }
}

/** sherpa-onnx-<os>-<cpu> packages (the native addon and its libraries): only the target's stays */
function pruneSherpa(context) {
  const os = { darwin: 'darwin', linux: 'linux', win32: 'win' }[context.electronPlatformName]
  const arch = ARCH[context.arch] || process.arch
  for (const res of findResourcesDirs(context.appOutDir)) {
    const dir = path.join(res, 'app.asar.unpacked', 'node_modules')
    if (!fs.existsSync(dir)) continue
    const kept = []
    let removed = 0
    for (const name of fs.readdirSync(dir)) {
      const m = name.match(/^sherpa-onnx-(darwin|linux|win)-([a-z0-9]+)$/)
      if (!m) continue
      if (m[1] === os && (arch === 'universal' || m[2] === arch)) kept.push(name)
      else {
        fs.rmSync(path.join(dir, name), { recursive: true, force: true })
        removed++
      }
    }
    console.log(`[after-pack] sherpa-onnx for ${os}/${arch}: kept ${kept.join(', ') || 'nothing'} (removed ${removed})`)
  }
}

exports.default = async function afterPack(context) {
  await patchLibsql(context)
  pruneLibsql(context)
  pruneSherpa(context)
}
