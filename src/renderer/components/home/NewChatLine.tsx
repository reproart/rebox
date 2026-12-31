import { Flex, Text, UnstyledButton } from '@mantine/core'
import { projectPrompt } from '@shared/projects'
import { displayName, hasAllTags } from '@shared/tags'
import { IconVocabulary } from '@tabler/icons-react'
import { type FC, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import type { StoredProject } from '@/hooks/useProjects'
import { useUIStore } from '@/stores/uiStore'

/**
 * Over the input box, with a tag chosen: what a new chat gets by itself (the tag, the project's words), and the
 * knowledge bases that have the tag in their name. Those are only offered: a tag opens nothing to the model.
 */
export const NewChatLine: FC<{ tag: string; project?: StoredProject; className?: string }> = ({
  tag,
  project,
  className,
}) => {
  const { t } = useTranslation()
  const { data: bases } = useKnowledgeBases()
  const chosen = useUIStore((s) => s.newSessionState.knowledgeBases) ?? []
  const setNewSessionState = useUIStore((s) => s.setNewSessionState)
  const offered = (bases ?? []).filter((kb) => hasAllTags(kb.name, [tag]))
  const turnedOn = useRef(new Set<number>())
  // left for another tag or page without a message: the next new chat must not have them
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the tag is left
  useEffect(
    () => () => {
      const mine = turnedOn.current
      if (mine.size > 0) {
        setNewSessionState((prev) => ({ ...prev, knowledgeBases: prev.knowledgeBases?.filter((x) => !mine.has(x.id)) }))
      }
      turnedOn.current = new Set()
    },
    [tag]
  )
  const toggle = (kb: { id: number; name: string }, on: boolean) => {
    if (on) turnedOn.current.delete(kb.id)
    else turnedOn.current.add(kb.id)
    setNewSessionState((prev) => {
      const rest = (prev.knowledgeBases ?? []).filter((x) => x.id !== kb.id)
      return { ...prev, knowledgeBases: on ? rest : [...rest, { id: kb.id, name: kb.name }] }
    })
  }
  return (
    <Flex gap="md" wrap="wrap" align="center" className={className} data-testid="new-chat-line">
      <Text size="xs" c="chatbox-tertiary" title={project ? projectPrompt(project) : undefined}>
        {project && projectPrompt(project)
          ? t('A new chat gets the tag #{{tag}}, the goal and the instructions of the project', { tag })
          : t('A new chat gets the tag #{{tag}}', { tag })}
      </Text>
      {offered.map((kb) => {
        const on = chosen.some((x) => x.id === kb.id)
        return (
          <UnstyledButton key={kb.id} aria-pressed={on} onClick={() => toggle(kb, on)}>
            <Flex align="center" gap={4}>
              <IconVocabulary size={14} color={on ? 'var(--chatbox-tint-brand)' : 'var(--rebox-icon)'} />
              <Text size="xs" c={on ? 'chatbox-brand' : 'chatbox-secondary'}>
                {on
                  ? t('Searches in {{name}}', { name: displayName(kb.name) })
                  : t('Search in {{name}} too?', { name: displayName(kb.name) })}
              </Text>
            </Flex>
          </UnstyledButton>
        )
      })}
    </Flex>
  )
}
