import { sanitizeUrl } from '@braintree/sanitize-url'
import { useTheme } from '@mui/material'
import {
  type CSSProperties,
  createContext,
  type ElementType,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import * as latex from '../packages/latex'
import { isRenderableCodeLanguage } from './Artifact'
import { AnswerImage } from './AnswerImage'
import 'katex/dist/katex.min.css' // `rehype-katex` does not import the CSS for you
import NiceModal from '@ebay/nice-modal-react'
import { ActionIcon, Flex, Loader, Stack, Text, Tooltip, useComputedColorScheme } from '@mantine/core'
import {
  IconBrandCpp,
  IconBrandCSharp,
  IconBrandCss3,
  IconBrandDocker,
  IconBrandGolang,
  IconBrandJavascript,
  IconBrandKotlin,
  IconBrandPhp,
  IconBrandPowershell,
  IconBrandPython,
  IconBrandReact,
  IconBrandRust,
  IconBrandSass,
  IconBrandSwift,
  IconBrandTypescript,
  IconBrandVue,
  IconCheck,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconFileTypeCsv,
  IconFileTypeHtml,
  IconFileTypeSql,
  IconFileTypeSvg,
  IconFileTypeTxt,
  IconFileTypeXml,
  IconJson,
  IconPlayerPlayFilled,
  type IconProps,
  IconWorldUpload,
} from '@tabler/icons-react'
import clsx from 'clsx'
import { splitCitations } from '@shared/sources'
import { SKIP, visit } from 'unist-util-visit'
import { useCopied } from '@/hooks/useCopied'
import { deployHtmlToEdgeOne } from '../packages/edgeone'
import { highlight, highlightSync, type ShikiTheme } from '../packages/shiki'
import * as toastActions from '../stores/toastActions'
import { ScalableIcon } from './common/ScalableIcon'
import IconDart from './icons/Dart'
import IconJava from './icons/Java'
import { MessageMermaid, SVGPreview } from './Mermaid'
import './shiki-code.css'

const CODE_BLOCK_COLLAPSE_LINE_THRESHOLD = 7

function remarkAddCodeIndex() {
  // biome-ignore lint/suspicious/noExplicitAny: remark AST nodes lack a friendly type here
  return (tree: any) => {
    let counter = 0
    visit(tree, 'code', (node) => {
      node.data = node.data || {}
      node.data.hProperties = node.data.hProperties || {}
      node.data.hProperties['data-code-index'] = counter++
    })
  }
}

const SOURCE_LINK = '#source-'

/** Turns the numbers of known sources in the words ("[3]") into links; not in code, formulas or other links */
function remarkSources(options: { known: Set<number> }) {
  // biome-ignore lint/suspicious/noExplicitAny: remark AST nodes lack a friendly type here
  return (tree: any) => {
    // biome-ignore lint/suspicious/noExplicitAny: remark AST nodes lack a friendly type here
    visit(tree, (node: any, index, parent: any) => {
      if (node.type === 'link' || node.type === 'linkReference') return SKIP
      if (node.type !== 'text' || !parent || index === undefined) return
      const parts = splitCitations(node.value, (n) => options.known.has(n))
      if (parts.every((p) => typeof p === 'string')) return
      const nodes = parts.map((p) =>
        typeof p === 'string'
          ? { type: 'text', value: p }
          : { type: 'link', url: `${SOURCE_LINK}${p}`, children: [{ type: 'text', value: String(p) }] }
      )
      parent.children.splice(index, 1, ...nodes)
      return [SKIP, index + nodes.length]
    })
  }
}

/** The number of a source at the end of a statement. Not taken along when the text is selected and copied. */
function SourceNumber({ n, onOpen }: { n: number; onOpen: (n: number, at: HTMLElement) => void }) {
  const { t } = useTranslation()
  return (
    <a
      href={`${SOURCE_LINK}${n}`}
      role="button"
      aria-label={t('Source {{n}}', { n }) ?? `Source ${n}`}
      data-source={n}
      className="source-number"
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onOpen(n, e.currentTarget)
      }}
    >
      {n}
    </a>
  )
}

/** Tells which line of the source each block of the text starts at (what a preview beside an editor scrolls by) */
function remarkBlockLines(options: { onBlockLines: (lines: number[]) => void }) {
  // biome-ignore lint/suspicious/noExplicitAny: remark AST nodes lack a friendly type here
  return (tree: any) => {
    // only what is drawn: raw html and link definitions leave no block behind
    options.onBlockLines(
      // biome-ignore lint/suspicious/noExplicitAny: remark AST nodes lack a friendly type here
      (tree.children as any[])
        .filter((n) => n.type !== 'html' && n.type !== 'definition' && n.type !== 'yaml')
        .map((n) => n.position?.start?.line ?? 0)
    )
  }
}

function Markdown(props: {
  children: string
  uniqueId?: string
  enableLaTeXRendering?: boolean
  enableMermaidRendering?: boolean
  hiddenCodeCopyButton?: boolean
  className?: string
  generating?: boolean
  forceColorScheme?: 'light' | 'dark'
  onCodeCopy?: () => void
  onPreviewWebpage?: () => void
  /** handles a link to a place inside the app (`#page`); the link then does not open a browser */
  onInternalLink?: (href: string) => void
  /** told, as the text is read, the line of the source each of its blocks starts at */
  onBlockLines?: (lines: number[]) => void
  /** makes the boxes of `- [ ]` lines clickable: told the line of the source (from 1) */
  onToggleTask?: (line: number) => void
  /** the numbers of sources that become links, and what a click on one does (see shared/sources.ts) */
  sources?: { known: Set<number>; onOpen: (n: number, at: HTMLElement) => void }
}) {
  const {
    children,
    uniqueId,
    enableLaTeXRendering = true,
    enableMermaidRendering = true,
    hiddenCodeCopyButton,
    className,
    generating,
    forceColorScheme,
    onCodeCopy,
    onPreviewWebpage,
    onInternalLink,
    onBlockLines,
    onToggleTask,
    sources,
  } = props

  const codeFences = useMemo(() => (children.match(/```/g) || []).length, [children])
  const generatingCodeIndex = useMemo(() => (codeFences % 2 === 0 ? -1 : Math.floor(codeFences / 2)), [codeFences])

  return (
    <ReactMarkdown
      remarkPlugins={[
        remarkGfm,
        ...(enableLaTeXRendering ? [remarkMath] : []),
        remarkBreaks,
        remarkAddCodeIndex,
        ...(onBlockLines ? [[remarkBlockLines, { onBlockLines }] as never] : []),
        ...(sources ? [[remarkSources, { known: sources.known }] as never] : []),
      ]}
      rehypePlugins={[rehypeKatex]}
      className={`break-words [overflow-wrap:anywhere] ${className || ''}`}
      // react-markdown's default defaultUrlTransform will incorrectly encode query parameters in URLs (e.g. & becomes &amp;)
      // Use sanitizeUrl here to avoid that and to prevent XSS attacks
      urlTransform={(url) => sanitizeUrl(url)}
      components={useMemo(
        () => ({
          // biome-ignore lint/suspicious/noExplicitAny: react-markdown code component props are loosely typed
          code: (props: any) => {
            const codeIndex = typeof props['data-code-index'] === 'number' ? props['data-code-index'] : -1
            return (
              <CodeRenderer
                {...props}
                uniqueId={uniqueId ? `${uniqueId}-code-${codeIndex}` : undefined}
                hiddenCodeCopyButton={hiddenCodeCopyButton}
                enableMermaidRendering={enableMermaidRendering}
                generating={generating && generatingCodeIndex === codeIndex}
                forceColorScheme={forceColorScheme}
                onCodeCopy={onCodeCopy}
                onPreviewWebpage={onPreviewWebpage}
              />
            )
          },
          img: ({ src, alt }) => <AnswerImage src={typeof src === 'string' ? src : undefined} alt={alt} />,
          ...(onToggleTask
            ? {
                li: ({ node, ...props }) => (
                  <TaskLineContext.Provider value={node?.position?.start.line}>
                    {/* the box is mark enough, a dot beside it is one too many */}
                    <li
                      {...props}
                      style={props.className?.includes('task-list-item') ? { listStyle: 'none' } : undefined}
                    />
                  </TaskLineContext.Provider>
                ),
                input: (props) => <TaskBox checked={!!props.checked} onToggle={onToggleTask} />,
              }
            : {}),
          a: ({ node, ...props }) => {
            const n = sources && props.href?.startsWith(SOURCE_LINK) ? Number(props.href.slice(SOURCE_LINK.length)) : 0
            if (sources?.known.has(n)) return <SourceNumber n={n} onOpen={sources.onOpen} />
            const internal = !!onInternalLink && !!props.href?.startsWith('#')
            return (
              <a
                {...props}
                target={internal ? undefined : '_blank'}
                rel="noreferrer"
                onClick={(e) => {
                  e.stopPropagation()
                  if (internal && props.href) {
                    e.preventDefault()
                    onInternalLink?.(props.href)
                  }
                }}
              />
            )
          },
        }),
        [
          uniqueId,
          hiddenCodeCopyButton,
          enableMermaidRendering,
          generating,
          generatingCodeIndex,
          forceColorScheme,
          onCodeCopy,
          onPreviewWebpage,
          onInternalLink,
          onToggleTask,
          sources,
        ]
      )}
    >
      {enableLaTeXRendering ? latex.processLaTeX(children) : children}
    </ReactMarkdown>
  )
}

export default memo(Markdown)

/** The line of the source a list item stands on, for the box inside it */
const TaskLineContext = createContext<number | undefined>(undefined)

function TaskBox({ checked, onToggle }: { checked: boolean; onToggle: (line: number) => void }) {
  const line = useContext(TaskLineContext)
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={() => line !== undefined && onToggle(line)}
      // the text around it folds and selects by clicks
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="cursor-pointer w-4 h-4 mr-1.5 align-[-3px]"
      style={{ accentColor: 'var(--chatbox-tint-brand)' }}
    />
  )
}

export const CodeRenderer = memo(
  (props: {
    children: string
    className?: string
    uniqueId?: string
    hiddenCodeCopyButton?: boolean
    generating?: boolean
    enableMermaidRendering?: boolean
    forceColorScheme?: 'light' | 'dark'
    onCodeCopy?: () => void
    onPreviewWebpage?: () => void
  }) => {
    const theme = useTheme()
    const {
      children,
      className,
      hiddenCodeCopyButton,
      generating,
      enableMermaidRendering,
      forceColorScheme,
      onCodeCopy,
      onPreviewWebpage,
    } = props
    const language = /language-(\w+)/.exec(className || '')?.[1] || 'text'
    if (!String(children).includes('\n')) {
      return <InlineCode className={className}>{children}</InlineCode>
    }
    if (language === 'mermaid' && enableMermaidRendering) {
      return <MessageMermaid source={String(children)} theme={theme.palette.mode} generating={generating} />
    }

    return (
      <>
        <BlockCode
          uniqueId={props.uniqueId}
          hiddenCodeCopyButton={hiddenCodeCopyButton}
          language={language}
          generating={generating}
          forceColorScheme={forceColorScheme}
          onCodeCopy={onCodeCopy}
          onPreviewWebpage={onPreviewWebpage}
        >
          {children}
        </BlockCode>
        {language === 'svg' ||
        (language === 'text' && String(children).startsWith('<svg')) ||
        (language === 'xml' && String(children).startsWith('<svg')) ||
        (language === 'html' && String(children).startsWith('<svg')) ? (
          <SVGPreview xmlCode={String(children)} className="max-w-sm" generating={generating} />
        ) : null}
      </>
    )
  }
)

const InlineCode = memo((props: { children: string; className?: string }) => {
  const { children, className } = props
  return (
    <code
      className={clsx(
        'bg-chatbox-background-secondary border border-solid border-chatbox-border-secondary rounded-sm px-1 py-0.5 mx-1',
        className
      )}
    >
      {children}
    </code>
  )
})

// Define the Context type
interface BlockCodeCollapsedStateContextType {
  collapsedStates: Record<string, boolean>
  toggleCollapse: (id: string) => void
  setCollapse: (id: string, collapsed: boolean) => void
  isCollapsed: (id: string) => boolean
  resetAll: () => void
}

// Create the Context
const BlockCodeCollapsedStateContext = createContext<BlockCodeCollapsedStateContextType | undefined>(undefined)

// Provider Props type
interface BlockCodeCollapsedStateProviderProps {
  children: ReactNode
  defaultCollapsed?: boolean // default collapsed state
}

// Provider component
export const BlockCodeCollapsedStateProvider: React.FC<BlockCodeCollapsedStateProviderProps> = ({
  children,
  defaultCollapsed = false,
}) => {
  const [collapsedStates, setCollapsedStates] = useState<Record<string, boolean>>({})

  // Toggle collapse state
  const toggleCollapse = useCallback(
    (id: string) => {
      setCollapsedStates((prev) => ({
        ...prev,
        [id]: typeof prev[id] === 'boolean' ? !prev[id] : !defaultCollapsed,
      }))
    },
    [defaultCollapsed]
  )

  // Set specific collapse state
  const setCollapse = useCallback((id: string, collapsed: boolean) => {
    setCollapsedStates((prev) => ({
      ...prev,
      [id]: collapsed,
    }))
  }, [])

  // Check if collapsed
  const isCollapsed = useCallback(
    (id: string) => collapsedStates[id] ?? defaultCollapsed,
    [collapsedStates, defaultCollapsed]
  )

  // Reset all states
  const resetAll = useCallback(() => {
    setCollapsedStates({})
  }, [])

  const value: BlockCodeCollapsedStateContextType = useMemo(
    () => ({
      collapsedStates,
      toggleCollapse,
      setCollapse,
      isCollapsed,
      resetAll,
    }),
    [collapsedStates, toggleCollapse, setCollapse, isCollapsed, resetAll]
  )

  return <BlockCodeCollapsedStateContext.Provider value={value}>{children}</BlockCodeCollapsedStateContext.Provider>
}

// Custom hook
export const useBlockCodeCollapsedState = (messageId: string) => {
  const context = useContext(BlockCodeCollapsedStateContext)
  // Markdown can be drawn outside a chat (the artifact panel, an agent's answer, the manual): a block of code there
  // keeps its own state, which is gone with it, instead of the page failing for want of a provider
  const [ownCollapsed, setOwnCollapsed] = useState(false)

  if (context === undefined) {
    return {
      collapsed: ownCollapsed,
      toggleCollapsed: () => setOwnCollapsed((c) => !c),
      setCollapsed: setOwnCollapsed,
    }
  }

  if (!messageId) {
    console.warn('useBlockCodeCollapsedState: messageId is empty, collapse state may not work correctly')
  }

  return {
    collapsed: context.isCollapsed(messageId),
    toggleCollapsed: () => context.toggleCollapse(messageId),
    setCollapsed: (collapsed: boolean) => context.setCollapse(messageId, collapsed),
  }
}

type BlockCodeProps = {
  language: string
  children: string
  uniqueId?: string
  hiddenCodeCopyButton?: boolean
  generating?: boolean
  forceColorScheme?: 'light' | 'dark'
  onCodeCopy?: () => void
  onPreviewWebpage?: () => void
}

const CodeIcons: { [key: string]: ElementType<IconProps> } = {
  HTML: IconFileTypeHtml,
  XML: IconFileTypeXml,
  JSON: IconJson,
  CSS: IconBrandCss3,
  SASS: IconBrandSass,
  SCSS: IconBrandSass,
  CSV: IconFileTypeCsv,
  SVG: IconFileTypeSvg,
  TEXT: IconFileTypeTxt,
  JAVASCRIPT: IconBrandJavascript,
  JS: IconBrandJavascript,
  TYPESCRIPT: IconBrandTypescript,
  TS: IconBrandTypescript,
  JSX: IconBrandReact,
  TSX: IconBrandReact,
  VUE: IconBrandVue,
  JAVA: IconJava,
  SWIFT: IconBrandSwift,
  KOTLIN: IconBrandKotlin,
  PYTHON: IconBrandPython,
  PY: IconBrandPython,
  PHP: IconBrandPhp,
  GO: IconBrandGolang,
  GOLANG: IconBrandGolang,
  CPP: IconBrandCpp,
  CSHARP: IconBrandCSharp,
  RUST: IconBrandRust,
  BASH: IconBrandPowershell,
  SHELL: IconBrandPowershell,
  POWERSHELL: IconBrandPowershell,
  SQL: IconFileTypeSql,
  MYSQL: IconFileTypeSql,
  DOCKER: IconBrandDocker,
  DOCKERFILE: IconBrandDocker,
  DART: IconDart,
}

function useShikiHtml(code: string, language: string, theme: ShikiTheme): string | null {
  const syncHtml = useMemo(() => highlightSync(code, language, theme), [code, language, theme])
  const [asyncHtml, setAsyncHtml] = useState<string | null>(null)

  useEffect(() => {
    if (syncHtml !== null) return
    let cancelled = false
    void highlight(code, language, theme).then((result) => {
      if (!cancelled) setAsyncHtml(result)
    })
    return () => {
      cancelled = true
    }
  }, [syncHtml, code, language, theme])

  return syncHtml ?? asyncHtml
}

const ShikiCodeBlock = memo(({ code, language, theme }: { code: string; language: string; theme: ShikiTheme }) => {
  const html = useShikiHtml(code, language, theme)
  const lineNumberStyle = useMemo(() => {
    const lines = code.split('\n').length
    const lineNumberWidth = `${Math.max(1, lines).toString().length}em`
    return {
      '--shiki-line-number-width': lineNumberWidth,
    } as CSSProperties
  }, [code])

  if (!html) {
    return (
      <div className="shiki-code-wrapper shiki-code-fallback" style={lineNumberStyle}>
        <pre>
          <code>{code}</code>
        </pre>
      </div>
    )
  }

  return (
    <div
      className="shiki-code-wrapper"
      style={lineNumberStyle}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: shiki generates safe HTML from code tokenization
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})

const BlockCode = memo(
  ({
    children,
    uniqueId,
    hiddenCodeCopyButton,
    language,
    generating,
    forceColorScheme,
    onCodeCopy,
    onPreviewWebpage,
  }: BlockCodeProps) => {
    const { t } = useTranslation()
    const computedColorScheme = useComputedColorScheme()
    const colorScheme = forceColorScheme || computedColorScheme
    const shikiTheme: ShikiTheme = colorScheme !== 'light' ? 'one-dark-pro' : 'one-light'
    const languageName = useMemo(() => language.toUpperCase(), [language])
    const isRenderableCode = useMemo(() => isRenderableCodeLanguage(language), [language])
    const [deploying, setDeploying] = useState(false)
    const canDeploy = useMemo(
      () => isRenderableCode && String(children).trim().length > 0,
      [children, isRenderableCode]
    )

    const icon = useMemo(() => CodeIcons[languageName] || IconCode, [languageName])

    const { copied, copy } = useCopied(String(children))
    const onClickCopy = useCallback(
      (event: React.MouseEvent) => {
        event.stopPropagation()
        event.preventDefault()
        copy()
        onCodeCopy?.()
      },
      [copy, onCodeCopy]
    )
    const onClickArtifact = useCallback(
      (event: React.MouseEvent) => {
        event.stopPropagation()
        event.preventDefault()
        NiceModal.show('artifact-preview', {
          htmlCode: String(children),
        }).catch(() => null)
      },
      [children]
    )

    const onClickDeploy = useCallback(
      async (event: React.MouseEvent) => {
        event.stopPropagation()
        event.preventDefault()
        if (!canDeploy) {
          return
        }
        // 应投放侧要求改触发点为分享按钮。但注意现在语义上是 mismatch 的
        onPreviewWebpage?.()
        setDeploying(true)
        try {
          const url = await deployHtmlToEdgeOne(String(children))
          await NiceModal.show('edgeone-deploy-success', { url })
        } catch (error) {
          toastActions.add((error as Error)?.message || t('Publish failed'))
        } finally {
          setDeploying(false)
        }
      },
      [canDeploy, children, t, onPreviewWebpage]
    )

    const needCollapse = useMemo(
      () => !!uniqueId && children.split('\n').length > CODE_BLOCK_COLLAPSE_LINE_THRESHOLD,
      [uniqueId, children]
    )
    const { collapsed, toggleCollapsed } = useBlockCodeCollapsedState(uniqueId || '')
    const onClickCollapse = (event: React.MouseEvent) => {
      event.stopPropagation()
      event.preventDefault()
      toggleCollapsed()
    }

    return (
      <Stack gap={0}>
        <Flex
          data-note-skip=""
          justify="space-between"
          className={clsx(
            'p-xs bg-chatbox-background-secondary rounded-t-md border border-solid border-[var(--chatbox-border-primary)] select-none',
            !needCollapse || !collapsed ? 'sticky top-0 z-10' : ''
          )}
        >
          <Flex align="center" gap="xs">
            {generating ? (
              <Loader size={10} />
            ) : (
              <ScalableIcon size={16} icon={icon} color="var(--chatbox-tint-tertiary)" />
            )}
            <Text span c="chatbox-tertiary" fw="600" className="font-mono">
              {languageName}
            </Text>
          </Flex>

          <Flex gap="xs" align="center">
            {!hiddenCodeCopyButton && (
              <Tooltip label={t('copy')} withArrow openDelay={1000}>
                <ActionIcon
                  variant="transparent"
                  color={copied ? 'chatbox-success' : 'chatbox-tertiary'}
                  size={20}
                  onClick={onClickCopy}
                >
                  {copied ? <IconCheck /> : <IconCopy />}
                </ActionIcon>
              </Tooltip>
            )}

            {isRenderableCode && (
              <Tooltip label={t('Preview')} withArrow openDelay={1000}>
                <ActionIcon variant="transparent" color="chatbox-tertiary" size={20} onClick={onClickArtifact}>
                  <IconPlayerPlayFilled />
                </ActionIcon>
              </Tooltip>
            )}

            {canDeploy && (
              <Tooltip label={t('Publish Webpage')} withArrow openDelay={1000}>
                <ActionIcon
                  variant="transparent"
                  color="chatbox-tertiary"
                  size={20}
                  onClick={onClickDeploy}
                  disabled={deploying}
                >
                  {deploying ? <Loader size={12} /> : <IconWorldUpload />}
                </ActionIcon>
              </Tooltip>
            )}

            {needCollapse && (
              <Tooltip label={collapsed ? t('Expand') : t('Collapse')} withArrow openDelay={1000}>
                <ActionIcon
                  variant="transparent"
                  color="chatbox-tertiary"
                  size={20}
                  onClick={onClickCollapse}
                  className={clsx('transition-transform ease-linear', !collapsed ? 'rotate-90' : '')}
                >
                  <IconChevronRight />
                </ActionIcon>
              </Tooltip>
            )}
          </Flex>
        </Flex>

        <Stack
          data-code-language={language}
          className={clsx(
            'border border-t-0 border-solid border-[var(--chatbox-border-primary)] rounded-b-md',
            needCollapse && collapsed && generating ? 'h-[10rem] overflow-hidden justify-end' : '',
            needCollapse && collapsed && !generating ? 'h-[10rem] overflow-auto' : ''
          )}
        >
          <ShikiCodeBlock code={children} language={language} theme={shikiTheme} />
        </Stack>
      </Stack>
    )
  }
)
