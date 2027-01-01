import { Flex } from '@mantine/core'
import { type FC, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chip } from '@/components/common/Chip'
import type { StoredProject } from '@/hooks/useProjects'

/** Of the tags on most things, as many as may fit in one line */
const TAGS_SHOWN = 20

/**
 * What the start screen can be narrowed to: everything or a project in the first line, a tag in the second. The tags are
 * in the order of the alphabet; folded, they take one line with the ones used most. The whole list folds again by
 * itself when a tag is chosen, as what was looked for is under it.
 */
export const HomeTags: FC<{
  /** the most used first */
  tags: { tag: string }[]
  projects: StoredProject[]
  chosen?: string
  onTag: (tag?: string) => void
}> = ({ tags: every, projects, chosen, onTag }) => {
  const { t, i18n } = useTranslation()
  const [all, setAll] = useState(false)
  const tags = useMemo(
    // a project stands in its own line, under its name
    () => every.map((x) => x.tag).filter((tag) => !projects.some((p) => p.tag === tag)),
    [every, projects]
  )
  // who gets a place in the one line: the chosen tag, then the most used
  const first = useMemo(() => {
    const own = chosen && !projects.some((p) => p.tag === chosen) ? [chosen] : []
    return [...new Set([...own, ...tags])].slice(0, TAGS_SHOWN)
  }, [tags, chosen, projects])
  const shown = useMemo(
    () => [...(all ? tags : first)].sort((a, b) => a.localeCompare(b, i18n.language, { numeric: true })),
    [all, tags, first, i18n.language]
  )

  const choose = (tag?: string) => {
    setAll(false)
    onTag(tag)
  }
  const chips = shown.map((tag) => (
    <Chip key={tag} label={`#${tag}`} on={tag === chosen} onClick={() => choose(tag === chosen ? undefined : tag)} />
  ))

  return (
    <div data-testid="home-tags">
      <Flex wrap="wrap" gap={4} role="group" aria-label={t('Projects') ?? 'Projects'} data-testid="home-projects">
        <Chip label={t('Everything') ?? ''} on={!chosen} onClick={() => choose(undefined)} />
        {projects.map((p) => (
          <Chip
            key={p.tag}
            label={p.name}
            strong
            // with how much is left to do
            count={p.tasks.filter((x) => !x.done).length}
            on={p.tag === chosen}
            onClick={() => choose(p.tag === chosen ? undefined : p.tag)}
          />
        ))}
      </Flex>
      {tags.length > 0 && (
        <Flex gap={4} mt={4} align="flex-start" role="group" aria-label={t('Tags') ?? 'Tags'}>
          {all ? (
            <Flex wrap="wrap" gap={4} className="flex-1 min-w-0" data-testid="all-tags">
              {chips}
            </Flex>
          ) : (
            <OneLine places={first.map((tag) => shown.indexOf(tag))}>{chips}</OneLine>
          )}
          <div className="flex-none">
            <Chip
              label={(all ? t('Fold') : t('All tags')) ?? ''}
              count={all ? undefined : tags.length}
              onClick={() => setAll(!all)}
            />
          </div>
        </Flex>
      )}
    </div>
  )
}

const GAP = 4

/**
 * As many of its children as fit in one line. They get their places in the order of `places` (indexes of the children)
 * and stand in their own order; the others are not there, for the Tab key neither.
 */
const OneLine: FC<{ places: number[]; children: ReactNode }> = ({ places, children }) => {
  const line = useRef<HTMLDivElement>(null)
  // no dependencies: a chip may have become wider or narrower in any render
  useLayoutEffect(() => {
    const el = line.current
    if (!el) return
    const measure = () => {
      const items = Array.from(el.children) as HTMLElement[]
      for (const item of items) item.style.display = ''
      const widths = items.map((item) => item.offsetWidth)
      let left = el.clientWidth + GAP
      let full = false
      for (const at of places) {
        left -= widths[at] + GAP
        full ||= left < 0
        if (full) items[at].style.display = 'none'
      }
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  })
  return (
    <div ref={line} className="flex flex-1 min-w-0 h-8 overflow-hidden [&>*]:flex-none" style={{ gap: GAP }}>
      {children}
    </div>
  )
}
