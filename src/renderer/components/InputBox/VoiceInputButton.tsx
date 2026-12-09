import { ActionIcon, Loader, Text } from '@mantine/core'
import { IconMicrophone, IconPlayerStopFilled } from '@tabler/icons-react'
import { type FC } from 'react'
import { useTranslation } from 'react-i18next'
import type { VoicePhase } from '@/packages/voice/useVoiceInput'
import { ScalableIcon } from '../common/ScalableIcon'

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/**
 * No tooltips: pressing the microphone is something you do again and again, and a hint on every press is noise.
 * The color and the shape say what is happening (the label stays for screen readers); problems are told in a
 * message (src/renderer/packages/voice/useVoiceInput.ts).
 *
 * The microphone of the input box: a press starts recording (red, with the time and a ring that follows
 * the loudness), the next press stops it and the text is recognized (a spinner), Esc drops the recording.
 */
export const VoiceInputButton: FC<{
  phase: VoicePhase
  seconds: number
  level: number
  onClick: () => void
}> = ({ phase, seconds, level, onClick }) => {
  const { t } = useTranslation()
  const label =
    phase === 'recording'
      ? t('Stop and recognize (Esc drops the recording)')
      : phase === 'transcribing'
        ? t('Recognizing…')
        : phase === 'starting'
          ? t('Opening the microphone…')
          : t('Voice input')

  return (
    <span className="shrink-0 mb-1 flex items-center gap-1.5">
      {phase === 'recording' && (
        <Text size="xs" c="red" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {clock(seconds)}
        </Text>
      )}
      <ActionIcon
        size={32}
        radius="xl"
        // pressed: the icon takes the brand color at once; red with a stop square means: speak now
        variant={phase === 'recording' ? 'filled' : phase === 'starting' ? 'light' : 'subtle'}
        color={phase === 'recording' ? 'red' : phase === 'starting' ? 'chatbox-brand' : 'chatbox-secondary'}
        disabled={phase === 'transcribing'}
        onClick={onClick}
        aria-label={label}
        style={
          phase === 'recording'
            ? {
                boxShadow: `0 0 0 ${Math.round(level * 8)}px rgba(250, 82, 82, 0.28)`,
                transition: 'box-shadow 120ms',
              }
            : undefined
        }
      >
        {phase === 'transcribing' ? (
          <Loader size={16} color="chatbox-secondary" />
        ) : phase === 'recording' ? (
          <ScalableIcon icon={IconPlayerStopFilled} size={14} />
        ) : (
          <ScalableIcon icon={IconMicrophone} size={18} strokeWidth={1.8} />
        )}
      </ActionIcon>
    </span>
  )
}
