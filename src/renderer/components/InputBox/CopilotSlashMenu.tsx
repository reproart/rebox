import { Avatar, Text } from '@mantine/core'
import { IconMessageCircle2Filled, IconQuote } from '@tabler/icons-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ImageInStorage } from '@/components/Image'
import type { SlashItem } from './useCopilotSlash'

/** The list of copilots and prompts that opens above the input when a message starts with `/` (see useCopilotSlash.ts) */
export function CopilotSlashMenu(props: {
  open: boolean
  items: SlashItem[]
  index: number
  onPick: (item: SlashItem) => void
  onHover: (index: number) => void
}) {
  const { t } = useTranslation()
  const active = useRef<HTMLDivElement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: keep the highlighted item in view
  useEffect(() => {
    // in braces: scrollIntoView gives a promise in newer Chromium, and React takes what an effect gives for its cleanup
    active.current?.scrollIntoView({ block: 'nearest' })
  }, [props.index, props.open])
  if (!props.open) return null

  return (
    <div className="relative h-0">
      <div
        role="listbox"
        aria-label={t('Copilots') || undefined}
        className="absolute bottom-1 left-0 z-20 w-full max-w-md max-h-72 overflow-y-auto rounded-xl border border-solid border-chatbox-border-primary bg-chatbox-background-primary shadow-md p-1"
      >
        {props.items.map((item, i) => {
          const selected = i === props.index
          const copilot = item.kind === 'copilot' ? item.copilot : undefined
          const name = item.kind === 'copilot' ? item.copilot.name : item.prompt.name
          const detail =
            item.kind === 'copilot'
              ? item.copilot.description?.trim() || item.copilot.prompt.trim().replace(/\s+/g, ' ')
              : item.prompt.detail
          return (
            <div
              key={item.kind === 'copilot' ? item.copilot.id : `prompt-${item.prompt.id}`}
              ref={selected ? active : undefined}
              role="option"
              aria-selected={selected}
              tabIndex={-1}
              className={`flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer ${selected ? 'bg-chatbox-background-brand-secondary' : ''}`}
              // mousedown, not click: the input must keep the focus
              onMouseDown={(e) => {
                e.preventDefault()
                props.onPick(item)
              }}
              onMouseEnter={() => props.onHover(i)}
            >
              <Avatar
                size={24}
                radius="xl"
                src={copilot?.avatar?.type === 'url' ? copilot.avatar.url : copilot?.picUrl}
              >
                {!copilot ? (
                  <IconQuote size={14} />
                ) : copilot.avatar?.type === 'storage-key' ? (
                  <ImageInStorage
                    storageKey={copilot.avatar.storageKey}
                    className="object-cover object-center w-full h-full"
                  />
                ) : (
                  <IconMessageCircle2Filled size={14} />
                )}
              </Avatar>
              <div className="min-w-0 flex-1">
                <Text size="sm" fw={500} truncate>
                  {name}
                </Text>
                <Text size="xs" c="chatbox-tertiary" truncate>
                  {detail}
                </Text>
              </div>
            </div>
          )
        })}
        <Text size="xs" c="chatbox-tertiary" px="xs" pt={4}>
          {props.items[props.index]?.kind === 'prompt'
            ? t('Puts the prompt into the input. ↑↓ choose, Enter pick, Esc close')
            : t('Answers the next message in this copilot’s way. ↑↓ choose, Enter pick, Esc close')}
        </Text>
      </div>
    </div>
  )
}
