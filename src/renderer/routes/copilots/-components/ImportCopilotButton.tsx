import NiceModal from '@ebay/nice-modal-react'
import { Button, FileButton } from '@mantine/core'
import type { CopilotDetail } from '@shared/types'
import { IconFileImport } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { v4 as uuidv4 } from 'uuid'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useMyCopilots } from '@/hooks/useCopilots'
import { useProviders } from '@/hooks/useProviders'
import { parseCopilotFile, uniqueCopilotName } from '@/packages/copilot-file'
import { describeDropped } from '@/packages/copilot-file-io'
import * as toastActions from '@/stores/toastActions'

/**
 * Adds a copilot from a file. The file is not trusted: it opens in the copilot editor for the user to read, with
 * what was left out for safety named above it, and is a copilot of the user's only once they save it.
 */
export function ImportCopilotButton() {
  const { t } = useTranslation()
  const store = useMyCopilots()
  const { providers } = useProviders()

  const hasModel = (provider: string, modelId: string) =>
    providers.some((p) => p.id === provider && p.models?.some((m) => m.modelId === modelId))

  const onFile = async (file: File | null) => {
    if (!file) return
    const result = parseCopilotFile(await file.text(), { newId: uuidv4, hasModel })
    if (!result.ok) {
      const reasons = {
        'too-large': t('The file is too large for a copilot.'),
        'not-json': t('This is not a copilot file.'),
        'not-a-copilot': t('This is not a copilot file.'),
        'newer-version': t('The file is from a newer version of Rebox. Update the app to open it.'),
        empty: t('The copilot in the file has no name or no prompt.'),
      }
      toastActions.add(reasons[result.error])
      return
    }
    const copilot: CopilotDetail = {
      ...result.copilot,
      name: uniqueCopilotName(
        result.copilot.name,
        store.copilots.map((c) => c.name)
      ),
    }
    void NiceModal.show('copilot-settings', {
      copilot,
      mode: 'create',
      notice: [
        t(
          'Imported from a file. Read the prompt and the skills before you save: they are instructions the model will follow.'
        ),
        ...describeDropped(result.dropped, t),
        ...(result.scripts - result.systemScripts > 0
          ? [
              t(
                'It carries {{count}} scripts. They run in an isolated sandbox (no files, no network, 5 seconds) and only when the model calls them.',
                { count: result.scripts - result.systemScripts }
              ),
            ]
          : []),
        ...(result.systemScripts > 0
          ? [
              t(
                'It carries {{count}} scripts that run ON YOUR COMPUTER (Python, Node.js, shell) with your rights. Read them before you save. None runs without asking you first, and a changed script asks again.',
                { count: result.systemScripts }
              ),
            ]
          : []),
      ],
      onSave: (saved: CopilotDetail) => store.addOrUpdate(saved),
    })
  }

  return (
    <FileButton onChange={(file) => void onFile(file)} accept=".json,application/json">
      {(props) => (
        <Button
          {...props}
          variant="outline"
          size="compact-xs"
          px="xs"
          leftSection={<ScalableIcon icon={IconFileImport} size={16} />}
          className="flex-shrink-0"
        >
          {t('Import')}
        </Button>
      )}
    </FileButton>
  )
}
