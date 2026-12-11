import { Button, Flex, Paper, Textarea } from '@mantine/core'
import { IconDeviceFloppy } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'

/** The card in which the user writes a note of their own (Markdown, and `#tags` as anywhere) */
export function NewNote(props: { onSave: (text: string) => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  return (
    <Paper withBorder radius="md" p="sm" data-testid="new-note">
      <Textarea
        autoFocus
        autosize
        minRows={4}
        maxRows={16}
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
        placeholder={t('Write a note. Markdown and #tags work here.') ?? ''}
        aria-label={t('New note') ?? 'New note'}
      />
      <Flex gap={2} mt="xs">
        <Button
          size="compact-xs"
          variant="light"
          leftSection={<ScalableIcon icon={IconDeviceFloppy} size={14} />}
          disabled={!draft.trim()}
          onClick={() => props.onSave(draft)}
        >
          {t('Save')}
        </Button>
        <Button size="compact-xs" variant="subtle" onClick={props.onCancel}>
          {t('cancel')}
        </Button>
      </Flex>
    </Paper>
  )
}
