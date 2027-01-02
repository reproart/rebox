import path, { resolve } from 'node:path'
import { TanStackRouterVite } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { visualizer } from 'rollup-plugin-visualizer'
import type { Plugin } from 'vite'
import { BRAND } from './src/shared/brand'
import { withCsp } from './src/shared/csp'
import packageJson from './release/app/package.json'
import { workerSource } from './scripts/vite-worker-source'
/**
 * Vite plugin to inject platform-appropriate viewport meta content.
 * Desktop builds omit `height=device-height` and `viewport-fit=cover` which trigger
 * Chromium's Virtual Keyboard API on macOS, causing an empty bottom margin on input focus.
 * See: https://github.com/chatboxai/chatbox/issues/2023
 */
export function injectViewportContent(): Plugin {
  const content = 'width=device-width, initial-scale=1, user-scalable=no'
  return {
    name: 'inject-viewport-content',
    transformIndexHtml(html) {
      return html.replace('%VIEWPORT_CONTENT%', content)
    },
  }
}

/** The name of the app (src/shared/brand.ts) into the title and the splash of the page */
export function brandName(): Plugin {
  return {
    name: 'brand-name',
    transformIndexHtml(html) {
      return html.replaceAll('%BRAND_NAME%', BRAND.name)
    },
  }
}

/**
 * The pages for developers (/dev) are not part of the built app: they only open in development, and one of them brings
 * a library of made-up names and texts that was loaded with every start.
 */
export function withoutDevPages(): Plugin {
  return {
    name: 'without-dev-pages',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      const page = /\/routes\/dev\/([\w-]+)\.tsx$/.exec(id.split(path.sep).join('/'))?.[1]
      if (!page) return null
      const route = page === 'route' ? '/dev' : page === 'index' ? '/dev/' : `/dev/${page}`
      return `import { createFileRoute, redirect } from '@tanstack/react-router'
export const Route = createFileRoute('${route}')({ beforeLoad: () => { throw redirect({ to: '/' }) } })`
    },
  }
}

/**
 * Puts the Content-Security-Policy (src/shared/csp.ts) into the built page. The page is loaded from a file,
 * where there is no HTTP header; the dev server's page is left alone (hot reload needs inline scripts).
 * Runs last, so that the hash of the inline script is the one of the final page.
 */
export function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html) => withCsp(html) },
  }
}

/**
 * Vite plugin to replace dvh units with vh units
 * This replaces the webpack string-replace-loader functionality
 */
export function dvhToVh(): Plugin {
  return {
    name: 'dvh-to-vh',
    transform(code, id) {
      if (id.endsWith('.css') || id.endsWith('.scss') || id.endsWith('.sass')) {
        return {
          code: code.replace(/(\d+)dvh/g, '$1vh'),
          map: null,
        }
      }
      return null
    },
  }
}

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production'
  // what the bundles are made of (stats.html) and their source maps: BUILD_REPORT=1 pnpm run build. They are not for the
  // app, which does not read them, and were a third of its size
  const withReport = process.env.BUILD_REPORT === '1'

  return {
    main: {
      plugins: [
        workerSource({ minify: isProduction }),
        ...(isProduction
          ? [
              withReport &&
                visualizer({
                  filename: 'release/app/dist/main/stats.html',
                  open: false,
                  title: 'Main Process Dependency Analysis',
                }),
            ]
          : [externalizeDepsPlugin()]),
      ].filter(Boolean),
      build: {
        outDir: isProduction ? 'release/app/dist/main' : undefined,
        lib: {
          entry: resolve(__dirname, 'src/main/main.ts'),
        },
        sourcemap: isProduction ? withReport && 'hidden' : true,
        minify: isProduction,
        rollupOptions: {
          external: Object.keys(packageJson.dependencies || {}),
          output: {
            entryFileNames: '[name].js',
            inlineDynamicImports: true,
          },
        },
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, './src/renderer'),
          '@shared': path.resolve(__dirname, './src/shared'),
          'src/shared': path.resolve(__dirname, './src/shared'),
          // linkedom (reads web pages) tries require('canvas') and falls back to its own shim when there is none.
          // Vite turns that optional require into an empty stub, so the fallback never ran: a page with a <canvas>
          // (a chart) failed with "createCanvas is not a function". The shim is used directly.
          canvas: path.resolve(__dirname, 'node_modules/linkedom/commonjs/canvas-shim.cjs'),
        },
      },
      define: {
        'process.type': '"browser"',
        // ws (under mqtt.js) tries the optional native bufferutil and utf-8-validate, which are not installed; Vite
        // would put a stub in their place. ws has its own code for both, and these switches say to use it.
        'process.env.WS_NO_BUFFER_UTIL': '"1"',
        'process.env.WS_NO_UTF_8_VALIDATE': '"1"',
        'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
        'process.env.CHATBOX_BUILD_TARGET': JSON.stringify(process.env.CHATBOX_BUILD_TARGET || 'unknown'),
        'process.env.CHATBOX_BUILD_PLATFORM': JSON.stringify(process.env.CHATBOX_BUILD_PLATFORM || 'unknown'),
        'process.env.CHATBOX_BUILD_CHANNEL': JSON.stringify(process.env.CHATBOX_BUILD_CHANNEL || 'unknown'),
        'process.env.USE_LOCAL_API': JSON.stringify(process.env.USE_LOCAL_API || ''),
        'process.env.USE_BETA_API': JSON.stringify(process.env.USE_BETA_API || ''),
        'process.env.USE_NEWDB_API': JSON.stringify(process.env.USE_NEWDB_API || ''),
        'process.env.USE_LOCAL_CHATBOX': JSON.stringify(process.env.USE_LOCAL_CHATBOX || ''),
        'process.env.USE_BETA_CHATBOX': JSON.stringify(process.env.USE_BETA_CHATBOX || ''),
      },
    },
    preload: {
      plugins: [
        withReport &&
          visualizer({
            filename: 'release/app/dist/preload/stats.html',
            open: false,
            title: 'Preload Process Dependency Analysis',
          }),
      ],
      build: {
        outDir: isProduction ? 'release/app/dist/preload' : undefined,
        lib: {
          entry: resolve(__dirname, 'src/preload/index.ts'),
        },
        sourcemap: isProduction ? withReport && 'hidden' : true,
        minify: isProduction,
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, './src/renderer'),
          '@shared': path.resolve(__dirname, './src/shared'),
          'src/shared': path.resolve(__dirname, './src/shared'),
        },
      },
    },
    renderer: {
      resolve: {
        alias: {
          '@': path.resolve(__dirname, 'src/renderer'),
          '@shared': path.resolve(__dirname, 'src/shared'),
        },
      },
      plugins: [
        TanStackRouterVite({
          target: 'react',
          autoCodeSplitting: true,
          routesDirectory: './src/renderer/routes',
          generatedRouteTree: './src/renderer/routeTree.gen.ts',
        }),
        react({}),
        dvhToVh(),
        injectViewportContent(),
        brandName(),
        contentSecurityPolicy(),
        withoutDevPages(),
        withReport &&
          visualizer({
            filename: 'release/app/dist/renderer/stats.html',
            open: false,
            title: 'Renderer Process Dependency Analysis',
          }),
      ].filter(Boolean),
      build: {
        outDir: isProduction ? 'release/app/dist/renderer' : undefined,
        target: 'es2020', // Avoid static initialization blocks for browser compatibility
        sourcemap: isProduction ? withReport && 'hidden' : true,
        minify: isProduction ? 'esbuild' : false, // Use esbuild for faster, less memory-intensive minification
        rollupOptions: {
          output: {
            entryFileNames: 'js/[name].[hash].js',
            chunkFileNames: 'js/[name].[hash].js',
            assetFileNames: (assetInfo) => {
              if (assetInfo.name?.endsWith('.css')) {
                return 'styles/[name].[hash][extname]'
              }
              if (/\.(woff|woff2|eot|ttf|otf)$/i.test(assetInfo.name || '')) {
                return 'fonts/[name].[hash][extname]'
              }
              if (/\.(png|jpg|jpeg|gif|svg|webp|ico)$/i.test(assetInfo.name || '')) {
                return 'images/[name].[hash][extname]'
              }
              return 'assets/[name].[hash][extname]'
            },
            // Optimize chunk splitting to reduce memory usage during build
            manualChunks(id) {
              const normalizedId = id.split(path.sep).join('/')
              const isNodeModulePackage = (pkg: string) => normalizedId.includes(`/node_modules/${pkg}/`)

              if (normalizedId.includes('/node_modules/')) {
                // Split large vendor chunks
                if (isNodeModulePackage('@ai-sdk') || isNodeModulePackage('ai')) {
                  return 'vendor-ai'
                }
                if (isNodeModulePackage('@mantine') || isNodeModulePackage('@tabler')) {
                  return 'vendor-ui'
                }
                // Mermaid is left to split itself: a chunk of it here took in what the page shares with it, and so
                // all the diagrams were loaded at every start
              }
            },
          },
        },
      },
      css: {
        modules: {
          generateScopedName: '[name]__[local]___[hash:base64:5]',
        },
        postcss: './postcss.config.cjs',
      },
      server: {
        port: Number(process.env.DEV_PORT) || 1212,
      },
      define: {
        'process.type': '"renderer"',
        'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
        'process.env.CHATBOX_BUILD_TARGET': JSON.stringify(process.env.CHATBOX_BUILD_TARGET || 'unknown'),
        'process.env.CHATBOX_BUILD_PLATFORM': JSON.stringify(process.env.CHATBOX_BUILD_PLATFORM || 'unknown'),
        'process.env.CHATBOX_BUILD_CHANNEL': JSON.stringify(process.env.CHATBOX_BUILD_CHANNEL || 'unknown'),
        'process.env.USE_LOCAL_API': JSON.stringify(process.env.USE_LOCAL_API || ''),
        'process.env.USE_BETA_API': JSON.stringify(process.env.USE_BETA_API || ''),
        'process.env.USE_NEWDB_API': JSON.stringify(process.env.USE_NEWDB_API || ''),
        'process.env.USE_LOCAL_CHATBOX': JSON.stringify(process.env.USE_LOCAL_CHATBOX || ''),
        'process.env.USE_BETA_CHATBOX': JSON.stringify(process.env.USE_BETA_CHATBOX || ''),
      },
      optimizeDeps: {
        // Force a fresh dep optimization on dev startup. This avoids stale .vite
        // cache artifacts that intermittently break MUI internals after branch or
        // dependency changes with runtime errors like "createTheme_default is not a function".
        force: true,
        include: ['mermaid'],
        esbuildOptions: {
          target: 'es2015',
        },
      },
    },
  }
})
