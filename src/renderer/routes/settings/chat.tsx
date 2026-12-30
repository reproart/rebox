import {
  Box,
  Button,
  FileButton,
  Flex,
  SegmentedControl,
  Slider,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core'
import { chatSessionSettings, getDefaultPrompt } from '@shared/defaults'
import { IconInfoCircle } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { AssistantAvatar, UserAvatar } from '@/components/common/Avatar'
import { Divider } from '@/components/common/Divider'
import MaxContextMessageCountSlider from '@/components/common/MaxContextMessageCountSlider'
import { MessageLayoutSelector } from '@/components/common/MessageLayoutPreview'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import SliderWithInput from '@/components/common/SliderWithInput'
import { handleImageInputAndSave, ImageInStorage } from '@/components/Image'
import { books } from '@/packages/books'
import { notesFolder } from '@/packages/notes-folder'
import platform from '@/platform'
import storage from '@/storage'
import { StorageKeyGenerator } from '@/storage/StoreStorage'
import { useSettingsStore } from '@/stores/settingsStore'
import { add as addToast } from '@/stores/toastActions'

const MAX_IMAGE_SIZE = 5 * 1024 * 1024 // 5MB

export const Route = createFileRoute('/settings/chat')({
  component: RouteComponent,
})

export function RouteComponent() {
  const { t } = useTranslation()
  const { setSettings, ...settings } = useSettingsStore((state) => state)

  return (
    <Stack gap="xxl" p="md">
      <Title order={5}>{t('Chat Settings')}</Title>

      {/* Default Settings */}
      <Stack gap="md">
        <Text fw="600">{t('Default Settings for New Conversation')}</Text>
        <Stack gap="xxs">
          <Text fw="500">{t('Prompt')}</Text>
          <Textarea
            value={settings.defaultPrompt || ''}
            autosize
            minRows={1}
            maxRows={12}
            onChange={(e) =>
              setSettings({
                defaultPrompt: e.currentTarget.value,
              })
            }
          />
          <Button
            variant="subtle"
            color="chatbox-gray"
            onClick={() => {
              setSettings({
                defaultPrompt: getDefaultPrompt(),
              })
            }}
            px={3}
            py={6}
            className=" self-start"
          >
            {t('Reset to Default')}
          </Button>
        </Stack>

        {/* Max Context Message Count */}
        <MaxContextMessageCountSlider
          wrapperProps={{ gap: 'xxs' }}
          labelProps={{ fw: undefined }}
          value={settings?.maxContextMessageCount ?? chatSessionSettings().maxContextMessageCount!}
          onChange={(v) => setSettings({ maxContextMessageCount: v })}
        />

        {/* Temperature */}
        <Stack gap="xxs">
          <Flex align="center" gap="xs">
            <Text size="sm">{t('Temperature')}</Text>
            <Tooltip
              label={t(
                'Modify the creativity of AI responses; the higher the value, the more random and intriguing the answers become, while a lower value ensures greater stability and reliability.'
              )}
              withArrow={true}
              maw={320}
              className="!whitespace-normal"
              zIndex={3000}
              events={{ hover: true, focus: true, touch: true }}
            >
              <ScalableIcon icon={IconInfoCircle} size={20} className="text-chatbox-tint-tertiary" />
            </Tooltip>
          </Flex>

          <SliderWithInput value={settings?.temperature} onChange={(v) => setSettings({ temperature: v })} max={2} />
        </Stack>

        {/* Top P */}
        <Stack gap="xxs">
          <Flex align="center" gap="xs">
            <Text size="sm">Top P</Text>
            <Tooltip
              label={t(
                'The topP parameter controls the diversity of AI responses: lower values make the output more focused and predictable, while higher values allow for more varied and creative replies.'
              )}
              withArrow={true}
              maw={320}
              className="!whitespace-normal"
              zIndex={3000}
              events={{ hover: true, focus: true, touch: true }}
            >
              <ScalableIcon icon={IconInfoCircle} size={20} className="text-chatbox-tint-tertiary" />
            </Tooltip>
          </Flex>

          <SliderWithInput value={settings?.topP} onChange={(v) => setSettings({ topP: v })} max={1} />
        </Stack>

        {/* Background Image */}
        <Stack gap="xs">
          <Text>{t('Background Image')}</Text>
          <Flex align="center" gap="sm" wrap="wrap">
            {settings.backgroundImageKey ? (
              <Box w={160} h={90} className="overflow-hidden rounded bg-chatbox-tertiary/20 flex-shrink-0">
                <ImageInStorage storageKey={settings.backgroundImageKey} className="object-cover w-full h-full" />
              </Box>
            ) : null}
            <Flex gap="xs" align="center">
              <FileButton
                onChange={(file) => {
                  if (file) {
                    if (file.size > MAX_IMAGE_SIZE) {
                      addToast(t('Support jpg or png file smaller than 5MB'))
                      return
                    }
                    const key = StorageKeyGenerator.picture('background-image')
                    handleImageInputAndSave(
                      file,
                      key,
                      () => setSettings({ backgroundImageKey: key }),
                      (k, v) => storage.setBlob(k, v)
                    )
                  }
                }}
                accept="image/png,image/jpeg"
              >
                {(props) => (
                  <Button {...props} variant="outline" size="xs">
                    {t('Upload Image')}
                  </Button>
                )}
              </FileButton>
              {!!settings.backgroundImageKey && (
                <Button color="chatbox-gray" size="xs" onClick={() => setSettings({ backgroundImageKey: undefined })}>
                  {t('Remove')}
                </Button>
              )}
            </Flex>
          </Flex>
        </Stack>

        {/* Stream output */}
        <Stack gap="xxs">
          <Flex align="center" gap="xs" justify="space-between">
            <Text size="sm">{t('Stream output')}</Text>
            <Switch
              // label={t('Stream output')}
              checked={settings?.stream ?? true}
              onChange={(v) => setSettings({ stream: v.target.checked })}
            />
          </Flex>
        </Stack>
      </Stack>

      <Divider />

      {/* Avatars */}
      <Stack gap="md">
        <Stack gap="xxs">
          <Text fw="600">{t('Edit Avatars')}</Text>
          <Text size="xs" c="chatbox-tertiary">
            {t('Support jpg or png file smaller than 5MB')}
          </Text>
        </Stack>

        {/* User Avatar' */}
        <Stack>
          <Text size="xs" c="chatbox-secondary">
            {t('User Avatar')}
          </Text>
          <Flex align="center" gap="xs">
            <UserAvatar size={56} avatarKey={settings.userAvatarKey} />
            <FileButton
              onChange={(file) => {
                if (file) {
                  if (file.size > MAX_IMAGE_SIZE) {
                    addToast(t('Support jpg or png file smaller than 5MB'))
                    return
                  }
                  const key = StorageKeyGenerator.picture('user-avatar')
                  handleImageInputAndSave(
                    file,
                    key,
                    () => setSettings({ userAvatarKey: key }),
                    (k, v) => storage.setBlob(k, v)
                  )
                }
              }}
              accept="image/png,image/jpeg"
            >
              {(props) => (
                <Button {...props} variant="outline" size="xs">
                  {t('Upload Image')}
                </Button>
              )}
            </FileButton>
            {!!settings.userAvatarKey && (
              <Button color="chatbox-gray" size="xs" onClick={() => setSettings({ userAvatarKey: undefined })}>
                {t('Delete')}
              </Button>
            )}
          </Flex>
        </Stack>

        {/* Default Assistant Avatar */}
        <Stack>
          <Text size="xs" c="chatbox-secondary">
            {t('Default Assistant Avatar')}
          </Text>
          <Flex align="center" gap="xs">
            <AssistantAvatar avatarKey={settings.defaultAssistantAvatarKey} size={56} />
            <FileButton
              onChange={(file) => {
                if (file) {
                  if (file.size > MAX_IMAGE_SIZE) {
                    addToast(t('Support jpg or png file smaller than 5MB'))
                    return
                  }
                  const key = StorageKeyGenerator.picture('default-assistant-avatar')
                  handleImageInputAndSave(
                    file,
                    key,
                    () => setSettings({ defaultAssistantAvatarKey: key }),
                    (k, v) => storage.setBlob(k, v)
                  )
                }
              }}
              accept="image/png,image/jpeg"
            >
              {(props) => (
                <Button {...props} variant="outline" size="xs">
                  {t('Upload Image')}
                </Button>
              )}
            </FileButton>
            {!!settings.defaultAssistantAvatarKey && (
              <Button
                color="chatbox-gray"
                size="xs"
                onClick={() => setSettings({ defaultAssistantAvatarKey: undefined })}
              >
                {t('Delete')}
              </Button>
            )}
          </Flex>
        </Stack>
      </Stack>

      <Divider />

      {/* Conversation Settings */}
      <Stack gap="md">
        <Text fw="600">{t('Conversation Settings')}</Text>

        {/* Display */}
        <Stack gap="sm">
          <Text c="chatbox-tertiary">{t('Display')}</Text>

          <MessageLayoutSelector
            value={settings.messageLayout ?? 'left'}
            onValueChange={(val) => setSettings({ messageLayout: val })}
          />

          <Switch
            label={t('Show Avatar')}
            checked={settings.showAvatar ?? true}
            onChange={() =>
              setSettings((draft) => {
                draft.showAvatar = !(draft.showAvatar ?? true)
              })
            }
          />

          <Switch
            label={t('show message word count')}
            checked={settings.showWordCount}
            onChange={() =>
              setSettings((draft) => {
                draft.showWordCount = !draft.showWordCount
              })
            }
          />

          {/* <Switch
            label={t('show message token count')}
            checked={settings.showTokenCount}
            onChange={() =>
              setSettings({
                showTokenCount: !settings.showTokenCount,
              })
            }
          /> */}

          <Switch
            label={t('show message token usage')}
            checked={settings.showTokenUsed}
            onChange={() =>
              setSettings({
                showTokenUsed: !settings.showTokenUsed,
              })
            }
          />

          <Switch
            label={t('show model name')}
            checked={settings.showModelName}
            onChange={() =>
              setSettings({
                showModelName: !settings.showModelName,
              })
            }
          />

          <Switch
            label={t('show message timestamp')}
            checked={settings.showMessageTimestamp}
            onChange={() =>
              setSettings({
                showMessageTimestamp: !settings.showMessageTimestamp,
              })
            }
          />

          <Switch
            label={t('show first token latency')}
            checked={settings.showFirstTokenLatency}
            onChange={() =>
              setSettings({
                showFirstTokenLatency: !settings.showFirstTokenLatency,
              })
            }
          />
        </Stack>

        {/* Function */}
        <Stack gap="sm">
          <Text c="chatbox-tertiary">{t('Function')}</Text>

          <Switch
            label={t('Auto-collapse code blocks')}
            checked={settings.autoCollapseCodeBlock}
            onChange={() =>
              setSettings({
                autoCollapseCodeBlock: !settings.autoCollapseCodeBlock,
              })
            }
          />
          <Switch
            label={t('Auto-Generate Chat Titles')}
            checked={settings.autoGenerateTitle}
            onChange={() =>
              setSettings({
                ...settings,
                autoGenerateTitle: !settings.autoGenerateTitle,
              })
            }
          />
          <Switch
            label={t('Spell Check')}
            checked={settings.spellCheck}
            onChange={() =>
              setSettings({
                ...settings,
                spellCheck: !settings.spellCheck,
              })
            }
          />
          <Switch
            label={t('Markdown Rendering')}
            checked={settings.enableMarkdownRendering}
            onChange={() =>
              setSettings({
                ...settings,
                enableMarkdownRendering: !settings.enableMarkdownRendering,
              })
            }
          />
          <Switch
            label={t('LaTeX Rendering (Requires Markdown)')}
            checked={settings.enableLaTeXRendering}
            onChange={() =>
              setSettings({
                ...settings,
                enableLaTeXRendering: !settings.enableLaTeXRendering,
              })
            }
          />
          <Switch
            label={t('Mermaid Diagrams & Charts Rendering')}
            checked={settings.enableMermaidRendering}
            onChange={() =>
              setSettings({
                ...settings,
                enableMermaidRendering: !settings.enableMermaidRendering,
              })
            }
          />
          <Switch
            label={t('Working rules')}
            checked={settings.workingRules !== false}
            description={t(
              'Short rules about sources and checking, added to the newest message only when the chat has tools that bring in outside text (the web, files, a knowledge base) or an expert. A chat without tools gets none.'
            )}
            onChange={(e) => setSettings({ workingRules: e.currentTarget.checked })}
          />
          <Stack gap={4}>
            <Text size="sm">{t('Order of the chat list')}</Text>
            <SegmentedControl
              value={settings.chatListSort === 'manual' ? 'manual' : 'activity'}
              onChange={(value) => setSettings({ chatListSort: value as 'activity' | 'manual' })}
              data={[
                { value: 'activity', label: t('By activity') },
                { value: 'manual', label: t('By hand') },
              ]}
            />
            <Text c="chatbox-tertiary" size="xs">
              {settings.chatListSort === 'manual'
                ? t('Chats stay where you put them by dragging; a new chat goes to the top.')
                : t(
                    'A chat you write in moves to the top, below the pinned ones, and the list is grouped by day. You can still drag a chat; the next message you write in it moves it up again.'
                  )}
            </Text>
          </Stack>
          <Switch
            label={t('Hints about tables, diagrams and pictures')}
            checked={settings.visualHints !== false}
            description={t(
              'A short hint to the model about when a table, a diagram or a picture makes an answer clearer, and when it does not. Not added to replies sent to Telegram.'
            )}
            onChange={(e) => setSettings({ visualHints: e.currentTarget.checked })}
          />
          <Switch
            label={t('Pictures from the web in answers')}
            checked={settings.webPicturesInAnswers !== false}
            description={t(
              'The model may show pictures of web pages it has read. They are loaded by the app, not by the window (no cookies, no addresses of your own network), and only if their address came from the chat or its sources. Off: only the caption is shown, with a link.'
            )}
            onChange={(e) => setSettings({ webPicturesInAnswers: e.currentTarget.checked })}
          />
          <Switch
            label={t('Inject default metadata')}
            checked={settings.injectDefaultMetadata}
            description={t('The current date, time and time zone')}
            onChange={() =>
              setSettings({
                ...settings,
                injectDefaultMetadata: !settings.injectDefaultMetadata,
              })
            }
          />
          <Switch
            label={t('Keep tool results only for the current turn')}
            checked={(settings.toolResultsInHistory ?? 'turn') === 'turn'}
            description={t(
              'Large results of tools (files read, search, MCP) are sent only in the turn they were produced, then replaced with a short note. Saves context and speeds up long chats; the model keeps what it said about them.'
            )}
            onChange={(e) =>
              setSettings({
                toolResultsInHistory: e.currentTarget.checked ? 'turn' : 'always',
              })
            }
          />
          <Switch
            label={t('Auto-preview artifacts')}
            checked={settings.autoPreviewArtifacts}
            description={t('Automatically render generated artifacts (e.g., HTML with CSS, JS, Tailwind)')}
            onChange={() =>
              setSettings({
                ...settings,
                autoPreviewArtifacts: !settings.autoPreviewArtifacts,
              })
            }
          />
          <Switch
            label={t('Paste long text as a file')}
            checked={settings.pasteLongTextAsAFile}
            description={t(
              'Pasting long text will automatically insert it as a file, keeping chats clean and reducing token usage with prompt caching.'
            )}
            onChange={() =>
              setSettings({
                ...settings,
                pasteLongTextAsAFile: !settings.pasteLongTextAsAFile,
              })
            }
          />
        </Stack>
      </Stack>

      <Divider />

      {/* Context Management */}
      <ContextManagementSection />
    </Stack>
  )
}

function ContextManagementSection() {
  const { t } = useTranslation()
  const { setSettings, ...settings } = useSettingsStore((state) => state)

  // Get strategy hint based on threshold value
  const strategyHint = useMemo(() => {
    const threshold = settings.compactionThreshold ?? 0.6
    if (threshold <= 0.5) {
      return t('Cost Priority: Compacts early to save tokens, may lose some context')
    }
    if (threshold >= 0.8) {
      return t('Context Priority: Preserves more context, uses more tokens')
    }
    return t('Balanced: Good balance between cost and context preservation')
  }, [settings.compactionThreshold, t])

  return (
    <Stack gap="xl">
      <Text fw="600">{t('Context Management')}</Text>

      {/* Auto Compaction Toggle */}
      <Stack gap="sm">
        <Flex align="center" gap="xs" justify="space-between">
          <Flex align="center" gap="xs">
            <Text size="sm">{t('Auto Compaction')}</Text>
            <Tooltip
              label={t(
                'Automatically summarize and compact conversation history when context size exceeds the threshold, preserving key information while reducing token usage.'
              )}
              withArrow={true}
              maw={320}
              className="!whitespace-normal"
              zIndex={3000}
              events={{ hover: true, focus: true, touch: true }}
            >
              <ScalableIcon icon={IconInfoCircle} size={20} className="text-chatbox-tint-tertiary" />
            </Tooltip>
          </Flex>
          <Switch
            checked={settings.autoCompaction ?? true}
            onChange={() =>
              setSettings({
                autoCompaction: !(settings.autoCompaction ?? true),
              })
            }
          />
        </Flex>
        <Text c="chatbox-tertiary" size="xs">
          {t('When enabled, conversations will be automatically summarized to manage context window usage.')}
        </Text>
      </Stack>

      {/* Compaction Threshold Slider */}
      <Stack gap="sm">
        <Flex align="center" gap="xs">
          <Text size="sm">{t('Compaction Threshold')}</Text>
          <Tooltip
            label={t(
              'The percentage of context window usage that triggers automatic compaction. Lower values save tokens but may lose context earlier.'
            )}
            withArrow={true}
            maw={320}
            className="!whitespace-normal"
            zIndex={3000}
            events={{ hover: true, focus: true, touch: true }}
          >
            <ScalableIcon icon={IconInfoCircle} size={20} className="text-chatbox-tint-tertiary" />
          </Tooltip>
        </Flex>

        <Stack gap="xs" mt="xs">
          <Slider
            min={0.4}
            max={0.9}
            step={0.05}
            value={settings.compactionThreshold ?? 0.6}
            onChange={(v) => setSettings({ compactionThreshold: v })}
            label={(v) => `${Math.round(v * 100)}%`}
            disabled={!(settings.autoCompaction ?? true)}
          />
          <Flex justify="space-between" px={2}>
            <Text size="xs" c="chatbox-tertiary">
              {t('Cost')}
            </Text>
            <Text size="xs" c="chatbox-tertiary">
              {t('Context')}
            </Text>
          </Flex>
        </Stack>

        <Text c="chatbox-tertiary" size="xs">
          {strategyHint}
        </Text>
      </Stack>

      {/* How much of the latest conversation a compaction leaves as it is */}
      <Stack gap="sm">
        <Text size="sm">{t('Latest exchanges kept word for word')}</Text>
        <Slider
          min={0}
          max={5}
          step={1}
          value={settings.compactionKeepExchanges ?? 2}
          onChange={(v) => setSettings({ compactionKeepExchanges: v })}
          label={(v) => `${v}`}
          marks={[0, 1, 2, 3, 4, 5].map((value) => ({ value, label: `${value}` }))}
        />
        <Text c="chatbox-tertiary" size="xs" mt="md">
          {t(
            'After a compaction the last exchanges (a request and its answer) stay as they are, so the style of the conversation and what "this" refers to carry over. Only what is before them is summarized. A new chapter starts the same way: with the last exchanges of the chapter before it. 0: summarize everything, and start a new chapter from nothing.'
          )}
        </Text>
      </Stack>

      {/* What the model may look up of earlier conversations */}
      <Stack gap="sm">
        <Text size="sm">{t('Memory of earlier conversations')}</Text>
        <SegmentedControl
          value={settings.chatMemory ?? 'chat'}
          onChange={(value) => setSettings({ chatMemory: value as 'off' | 'chat' | 'all' })}
          data={[
            { value: 'off', label: t('Off') },
            { value: 'chat', label: t('This chat') },
            { value: 'all', label: t('All chats') },
          ]}
        />
        <Text c="chatbox-tertiary" size="xs">
          {(settings.chatMemory ?? 'chat') === 'off'
            ? t('The model sees only what is in its context: the summary and the latest messages.')
            : (settings.chatMemory ?? 'chat') === 'chat'
              ? t(
                  'You always see the whole chat; the model gets a summary and the latest messages. When you ask "do you remember…", it can search and read the earlier part of this chat.'
                )
              : t(
                  'Also lets the model search your other chats when you ask about something discussed there. The fragments it reads are sent to the model provider like any message.'
                )}
        </Text>
      </Stack>

      {/* Web search in a new chat: off unless the user wants it (the welcome setup offers it) */}
      <Switch
        label={t('Web search on in new chats')}
        checked={settings.newChatsWebSearch === true}
        description={t(
          'A new chat starts with web search on. It needs a search provider (Settings → Web Search); you can switch it off in a chat at any time.'
        )}
        onChange={(e) => setSettings({ newChatsWebSearch: e.currentTarget.checked })}
      />

      {/* The notes the user saved: may the model search them */}
      <Switch
        label={t('Let the model search my notes')}
        checked={settings.notesForModel === true}
        description={t(
          'The model gets tools to search and read your notes, both the ones saved in the app and the ones in the notes folder, when you refer to them. With a notes folder it can also create and edit notes there, asking you each time. What it reads is sent to the model provider like any message. Off by default.'
        )}
        onChange={(e) => setSettings({ notesForModel: e.currentTarget.checked })}
      />

      {/* the shared-notes protocol: the tools a model trained on the notes expects (shared/notes-protocol.ts) */}
      <Switch
        label={t('Notes as a model trained on them expects')}
        checked={settings.notesProtocol === true}
        disabled={settings.notesForModel !== true}
        description={t(
          'The tools of the shared-notes protocol instead of the usual notes tools: search and read the notes folder and the notes saved in the app, in the words a model trained on your notes learned (the same in Hermes). Writing notes is not offered then. Turn it on when you use such a model; new chats only.'
        )}
        onChange={(e) => setSettings({ notesProtocol: e.currentTarget.checked })}
      />

      {/* the reading mode: a click on the empty field turns the page */}
      <Switch
        label={t('Turn pages by a click on the empty field')}
        checked={settings.readerClickPaging !== false}
        description={t(
          'A click beside the text turns the page like Page Down and Page Up: the right field forward, the left back. It works in chats, in the notes saved in the app and in the reading mode of books and documents (where two quiet buttons also show in the lower right corner). Switch it off if you want nothing but the text to react.'
        )}
        onChange={(e) => setSettings({ readerClickPaging: e.currentTarget.checked })}
      />

      {/* what the reader highlighted in books and documents: may the model see it */}
      <Switch
        label={t('Let the model see my highlights')}
        checked={settings.highlightsForModel === true}
        description={t(
          'In a chat about a book, the model gets a tool to read the words you highlighted with the text around them and your notes on them (and the same for documents of the notes folder, when it may search them). What it reads is sent to the model provider like any message. Off by default.'
        )}
        onChange={(e) => setSettings({ highlightsForModel: e.currentTarget.checked })}
      />

      {/* A folder of .md/.txt files (an iA Writer library...) as a second source on the Notes page */}
      {platform.type === 'desktop' && <NotesFolderSetting />}
      {platform.type === 'desktop' && <BooksFolderSetting />}
    </Stack>
  )
}

/** The notes folder: chosen here, shown on the Notes page next to the app's own notes (off until a folder is chosen) */
function NotesFolderSetting() {
  const { t } = useTranslation()
  const folder = useSettingsStore((s) => s.notesFolder)
  const setSettings = useSettingsStore((s) => s.setSettings)
  return (
    <Stack gap={6}>
      <Text size="sm">{t('Notes folder')}</Text>
      <Flex align="center" gap="xs" wrap="wrap">
        {folder && (
          <Text size="xs" truncate="start" maw={420} title={folder}>
            <bdi>{folder}</bdi>
          </Text>
        )}
        <Button
          size="xs"
          variant="light"
          onClick={async () => {
            const res = await notesFolder.choose()
            if (!res.canceled) setSettings({ notesFolder: res.path })
          }}
        >
          {folder ? t('Change folder') : t('Choose a folder')}
        </Button>
        {folder && (
          <Button size="xs" variant="subtle" color="gray" onClick={() => setSettings({ notesFolder: undefined })}>
            {t('Stop using it')}
          </Button>
        )}
      </Flex>
      <Text size="xs" c="chatbox-tertiary">
        {t(
          'A folder with .md and .txt files (for example an iA Writer library) becomes a second list on the Notes page, next to the notes kept in Rebox. Rebox only reads, edits and creates note files there; deleting moves a note to the trash. The files stay yours.'
        )}
      </Text>
    </Stack>
  )
}

/** The books folder: chosen here, its EPUB books are listed on the Books page (off until a folder is chosen) */
function BooksFolderSetting() {
  const { t } = useTranslation()
  const folder = useSettingsStore((s) => s.booksFolder)
  const setSettings = useSettingsStore((s) => s.setSettings)
  return (
    <Stack gap={6}>
      <Text size="sm">{t('Books folder')}</Text>
      <Flex align="center" gap="xs" wrap="wrap">
        {folder && (
          <Text size="xs" truncate="start" maw={420} title={folder}>
            <bdi>{folder}</bdi>
          </Text>
        )}
        <Button
          size="xs"
          variant="light"
          onClick={async () => {
            const res = await books.chooseFolder()
            if (!res.canceled) setSettings({ booksFolder: res.path })
          }}
        >
          {folder ? t('Change folder') : t('Choose a folder')}
        </Button>
        {folder && (
          <Button size="xs" variant="subtle" color="gray" onClick={() => setSettings({ booksFolder: undefined })}>
            {t('Stop using it')}
          </Button>
        )}
      </Flex>
      <Text size="xs" c="chatbox-tertiary">
        {t(
          'The EPUB and PDF books of this folder (and of its folders) are listed on the Books page. Rebox only reads them. The files stay yours.'
        )}
      </Text>
    </Stack>
  )
}
