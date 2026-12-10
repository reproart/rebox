import { ActionIcon, Button, Checkbox, Collapse, Flex, Stack, Text, Textarea, TextInput } from '@mantine/core'
import {
  STARTER_ACTION_TEXT_MAX,
  STARTER_ACTIONS_MAX,
  STARTER_GREETING_MAX,
  STARTER_LABEL_MAX,
  STARTER_TEMPLATE_MAX,
  type Starter,
  type StarterAction,
} from '@shared/starter'
import { IconChevronDown, IconChevronRight, IconTrash } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'

/**
 * How a chat from this copilot starts (see shared/starter.ts): a greeting on the new-chat screen, a template for
 * the first message with fields, and quick actions. The values are kept as typed; they are cleaned when saved.
 */
export function CopilotStarterEditor(props: { value?: Starter; onChange: (starter: Starter | undefined) => void }) {
  const { t } = useTranslation()
  const starter = props.value ?? {}
  const actions = starter.actions ?? []
  const [open, setOpen] = useState(() => !!(starter.greeting || starter.template || actions.length > 0))

  const set = (patch: Partial<Starter>) => {
    const next = { ...starter, ...patch }
    props.onChange(!next.greeting && !next.template && !(next.actions?.length ?? 0) ? undefined : next)
  }
  const updateAction = (index: number, patch: Partial<StarterAction>) =>
    set({ actions: actions.map((a, i) => (i === index ? { ...a, ...patch } : a)) })

  return (
    <Stack gap="xs">
      <Button
        variant="subtle"
        size="xs"
        px={0}
        justify="flex-start"
        onClick={() => setOpen((v) => !v)}
        leftSection={<ScalableIcon icon={open ? IconChevronDown : IconChevronRight} size={14} />}
      >
        {t('Start of a chat')}
        {starter.greeting || starter.template || actions.length > 0 ? ' •' : ''}
      </Button>
      <Collapse in={open}>
        <Stack gap="sm" pl="sm" className="border-0 border-l border-solid border-chatbox-border-primary">
          <Textarea
            size="xs"
            label={t('Greeting')}
            description={t('Shown on the new-chat screen instead of the prompt. The model does not get it.')}
            value={starter.greeting ?? ''}
            maxLength={STARTER_GREETING_MAX}
            autosize
            minRows={1}
            maxRows={4}
            onChange={(e) => set({ greeting: e.currentTarget.value })}
          />
          <Textarea
            size="xs"
            label={t('Template of the first message')}
            description={t(
              'Goes into the input when the chat starts. Write {{field}} where the user fills something in, or {{fieldWithValue}}. Tab jumps to the next field; a message with an unfilled field is not sent.',
              // the braces are shown as they are to be typed, not filled in
              { field: '{{field}}', fieldWithValue: '{{field|ready value}}', interpolation: { escapeValue: false } }
            )}
            placeholder={'Translate into {{language|English}}:\n\n{{text}}'}
            value={starter.template ?? ''}
            maxLength={STARTER_TEMPLATE_MAX}
            autosize
            minRows={2}
            maxRows={8}
            onChange={(e) => set({ template: e.currentTarget.value })}
          />

          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('Quick actions')}
            </Text>
            <Text size="xs" c="chatbox-tertiary">
              {t(
                'Buttons above the input of chats from this copilot. A click puts the phrase after what is typed, or sends it at once.'
              )}
            </Text>
            {actions.map((action, i) => (
              <Stack
                // biome-ignore lint/suspicious/noArrayIndexKey: actions have no id and are edited in place
                key={i}
                gap={4}
                p="xs"
                className="rounded-md border border-solid border-chatbox-border-primary"
              >
                <Flex gap="xs" align="center">
                  <TextInput
                    size="xs"
                    style={{ flex: 1 }}
                    placeholder={t('Button label') || ''}
                    value={action.label}
                    maxLength={STARTER_LABEL_MAX}
                    onChange={(e) => updateAction(i, { label: e.currentTarget.value })}
                  />
                  <Checkbox
                    size="xs"
                    label={t('Send at once')}
                    checked={!!action.send}
                    onChange={(e) => updateAction(i, { send: e.currentTarget.checked })}
                  />
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="red"
                    aria-label={t('Delete') || undefined}
                    onClick={() => set({ actions: actions.filter((_, k) => k !== i) })}
                  >
                    <ScalableIcon icon={IconTrash} size={14} />
                  </ActionIcon>
                </Flex>
                <Textarea
                  size="xs"
                  placeholder={t('The phrase') || ''}
                  value={action.text}
                  maxLength={STARTER_ACTION_TEXT_MAX}
                  autosize
                  minRows={1}
                  maxRows={4}
                  onChange={(e) => updateAction(i, { text: e.currentTarget.value })}
                />
              </Stack>
            ))}
            <Flex>
              <Button
                variant="default"
                size="xs"
                disabled={actions.length >= STARTER_ACTIONS_MAX}
                onClick={() => set({ actions: [...actions, { label: '', text: '' }] })}
              >
                {t('Add a quick action')}
              </Button>
            </Flex>
          </Stack>
        </Stack>
      </Collapse>
    </Stack>
  )
}
