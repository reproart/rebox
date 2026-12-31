import { Text } from '@mantine/core'
import { ATTACHED_PICTURE, type PictureResultUi } from '@shared/pictures'
import { mediaParts, resultText } from '@shared/tool-media'
import { stripToolResultUi, TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { MessageToolCallPart } from '@shared/types'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PictureGallery } from '@/components/chat/PictureGallery'
import { QuietRow } from './QuietRow'

/** A picture the model drew: the picture itself, and under it one quiet line that opens into what was asked for */
export const DrawnPictureUI: FC<{ part: MessageToolCallPart }> = ({ part }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const toggle = () => setOpen((o) => !o)
  const asked = String((part.args as { prompt?: unknown } | undefined)?.prompt ?? '')
  if (part.state === 'call')
    return (
      <QuietRow label={t('Drawing a picture')} status="running" expanded={open} onToggle={toggle}>
        {asked && <Text size="xs">{asked}</Text>}
      </QuietRow>
    )

  const ui = (part.result as Record<string, unknown> | undefined)?.[TOOL_RESULT_UI_KEY] as PictureResultUi | undefined
  if (ui && 'declined' in ui) return <QuietRow label={t('Picture not wanted')} expanded={false} />
  const storageKey = mediaParts(part.result).find((m) => m.kind === 'image')?.storageKey
  if (!ui || !storageKey) {
    const failure = (part.result as { error?: unknown } | undefined)?.error
    return (
      <QuietRow label={t('The picture was not drawn')} status="error" expanded={open} onToggle={toggle}>
        <Text size="xs">{failure ? String(failure) : resultText(stripToolResultUi(part.result))}</Text>
      </QuietRow>
    )
  }

  const { picture } = ui
  const from = picture.from === ATTACHED_PICTURE ? t('from your picture') : picture.from
  return (
    <div className="my-2" data-testid="drawn-picture">
      <PictureGallery pictures={[{ storageKey }]} height={320} />
      <QuietRow
        label={[picture.id, picture.model].join(' · ')}
        detail={picture.from ? `← ${from}` : undefined}
        expanded={open}
        onToggle={toggle}
      >
        <Text size="xs" className="whitespace-pre-wrap">
          {picture.prompt}
        </Text>
      </QuietRow>
    </div>
  )
}
