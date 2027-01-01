import { createRequire } from 'node:module'
import path from 'node:path'
import type { Plugin } from 'vite'

// the esbuild that Vite itself uses
const esbuild = createRequire(createRequire(import.meta.url).resolve('vite'))('esbuild') as typeof import('esbuild')

const SUFFIX = '?worker-source'

/**
 * `import code from './x.worker?worker-source'`: the file with all it imports as one script, as text. The main process
 * gives it to `new Worker(code, { eval: true })`, so there is no second file to find: the same in development, in the
 * tests and inside the packaged app.
 */
export function workerSource(opts: { minify?: boolean } = {}): Plugin {
  return {
    name: 'worker-source',
    enforce: 'pre',
    resolveId(id, importer) {
      if (!id.endsWith(SUFFIX) || !importer) return null
      return `${path.resolve(path.dirname(importer), id.slice(0, -SUFFIX.length))}.ts${SUFFIX}`
    },
    async load(id) {
      if (!id.endsWith(SUFFIX)) return null
      const out = await esbuild.build({
        entryPoints: [id.slice(0, -SUFFIX.length)],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        write: false,
        metafile: true,
        minify: opts.minify,
        // names in error messages (and in the checks of libraries) stay
        keepNames: true,
        logLevel: 'error',
      })
      for (const file of Object.keys(out.metafile.inputs)) {
        if (!file.includes('node_modules')) this.addWatchFile(path.resolve(file))
      }
      return { code: `export default ${JSON.stringify(out.outputFiles[0].text)}`, map: null }
    },
  }
}
