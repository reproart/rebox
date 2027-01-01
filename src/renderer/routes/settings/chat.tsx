import { Button, FileButton, Flex, Stack, Tabs, Text, Textarea, Title, Tooltip } from '@mantine/core'
import { chatSessionSettings, getDefaultPrompt } from '@shared/defaults'
import { NARROW_WIDTH_MAX, NARROW_WIDTH_MIN } from '@shared/narrow-width'
import type { Settings } from '@shared/types'
import { IconInfoCircle } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import type { FC, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AssistantAvatar, UserAvatar } from '@/components/common/Avatar'
import MaxContextMessageCountSlider from '@/components/common/MaxContextMessageCountSlider'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import SliderWithInput from '@/components/common/SliderWithInput'
import { handleImageInputAndSave, ImageInStorage } from '@/components/Image'
import { AttachedFilesReading, canChooseReading } from '@/components/settings/AttachedFilesReading'
import { AnyOfRow, ChoiceRow, Fold, FolderRow, OtherRow, Part, SliderRow, SwitchRow } from '@/components/settings/rows'
import { books } from '@/packages/books'
import { notesFolder } from '@/packages/notes-folder'
import platform from '@/platform'
import storage from '@/storage'
import { StorageKeyGenerator } from '@/storage/StoreStorage'
import { useSettingsStore } from '@/stores/settingsStore'
import { add as addToast } from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'

const MAX_IMAGE_SIZE = 5 * 1024 * 1024 // 5MB

export const Route = createFileRoute('/settings/chat')({
  component: RouteComponent,
})

/**
 * Settings of every chat, in three parts that each fit on a screen: how chats look, how the model answers, and what it
 * may look up. What is seldom changed is folded at the end of its part.
 */
export function RouteComponent() {
  return <ChatSettings />
}

/** `toFiles`: opened at how attached files are read (a file could not be) */
export function ChatSettings({ toFiles = false }: { toFiles?: boolean }) {
  const { t } = useTranslation()
  return (
    <Stack gap="md" p="md" maw={820}>
      <Title order={5}>{t('Chat Settings')}</Title>
      <Tabs defaultValue={toFiles ? 'answers' : 'view'} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="view">{t('Appearance')}</Tabs.Tab>
          <Tabs.Tab value="answers">{t('Answers')}</Tabs.Tab>
          <Tabs.Tab value="memory">{t('Memory and notes')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="view">
          <View />
        </Tabs.Panel>
        <Tabs.Panel value="answers">
          <Answers toFiles={toFiles} />
        </Tabs.Panel>
        <Tabs.Panel value="memory">
          <Memory />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  )
}

function View() {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s)
  const { setSettings } = settings
  const wide = useUIStore((s) => s.widthFull)
  const setWide = useUIStore((s) => s.setWidthFull)
  const narrowWidth = useUIStore((s) => s.narrowWidth)
  const setNarrowWidth = useUIStore((s) => s.setNarrowWidth)
  const hideSidebar = useUIStore((s) => s.hideSidebarAfterChoice)
  const setHideSidebar = useUIStore((s) => s.setHideSidebarAfterChoice)

  const under: { label: string; key: keyof Settings }[] = [
    { label: t('model'), key: 'showModelName' },
    { label: t('tokens'), key: 'showTokenUsed' },
    { label: t('cost'), key: 'showCost' },
    { label: t('time'), key: 'showMessageTimestamp' },
    { label: t('words'), key: 'showWordCount' },
    { label: t('delay'), key: 'showFirstTokenLatency' },
  ]
  return (
    <Stack gap="lg">
      <Part name={t('Messages')}>
        <ChoiceRow
          name={t('Layout')}
          value={settings.messageLayout ?? 'left'}
          options={[
            { value: 'left', label: t('Classic') },
            { value: 'bubble', label: t('Bubble') },
          ]}
          onChange={(messageLayout) => setSettings({ messageLayout })}
        />
        <ChoiceRow
          name={t('Text width')}
          value={wide ? 'wide' : 'column'}
          options={[
            { value: 'column', label: t('Column') },
            { value: 'wide', label: t('Full width') },
          ]}
          onChange={(value) => setWide(value === 'wide')}
        />
        <SliderRow
          name={t('Width of the column')}
          value={narrowWidth}
          min={NARROW_WIDTH_MIN}
          max={NARROW_WIDTH_MAX}
          step={5}
          show={(v) => `${v}%`}
          disabled={wide}
          onChange={setNarrowWidth}
          testId="narrow-width"
        />
        <AnyOfRow
          name={t('Shown under a message')}
          options={under.map(({ label, key }) => ({
            label,
            // the cost is shown until it is switched off
            on: key === 'showCost' ? settings[key] !== false : !!settings[key],
            onToggle: () => setSettings({ [key]: key === 'showCost' ? settings[key] === false : !settings[key] }),
          }))}
        />
      </Part>
      <Part name={t('Chat list and reading')}>
        <ChoiceRow
          name={t('Order of the chat list')}
          more={
            settings.chatListSort === 'manual'
              ? t('Chats stay where you put them by dragging; a new chat goes to the top.')
              : t(
                  'A chat you write in moves to the top, below the pinned ones, and the list is grouped by day. You can still drag a chat; the next message you write in it moves it up again.'
                )
          }
          value={settings.chatListSort === 'manual' ? 'manual' : 'activity'}
          options={[
            { value: 'activity', label: t('By activity') },
            { value: 'manual', label: t('By hand') },
          ]}
          onChange={(chatListSort) => setSettings({ chatListSort })}
        />
        <SwitchRow
          name={t('Hide the sidebar after choosing an item in it')}
          on={hideSidebar}
          onChange={setHideSidebar}
          testId="hide-sidebar-after-choice"
        />
        <SwitchRow
          name={t('Turn pages by a click on the empty field')}
          more={t(
            'A click beside the text turns the page like Page Down and Page Up: the right field forward, the left back. It works in chats, in the notes saved in the app and in the reading mode of books and documents (where two quiet buttons also show in the lower right corner). Switch it off if you want nothing but the text to react.'
          )}
          on={settings.readerClickPaging !== false}
          onChange={(readerClickPaging) => setSettings({ readerClickPaging })}
          testId="click-paging"
        />
      </Part>
      <div>
        <Fold
          name={t('Avatars and background')}
          inside={[t('User Avatar'), t('Default Assistant Avatar'), t('Background Image')]}
        >
          <PictureRow
            name={t('User Avatar')}
            fileKey="user-avatar"
            stored={settings.userAvatarKey}
            onChange={(userAvatarKey) => setSettings({ userAvatarKey })}
          >
            <UserAvatar size={40} avatarKey={settings.userAvatarKey} />
          </PictureRow>
          <PictureRow
            name={t('Default Assistant Avatar')}
            fileKey="default-assistant-avatar"
            stored={settings.defaultAssistantAvatarKey}
            onChange={(defaultAssistantAvatarKey) => setSettings({ defaultAssistantAvatarKey })}
          >
            <AssistantAvatar size={40} avatarKey={settings.defaultAssistantAvatarKey} />
          </PictureRow>
          <SwitchRow
            name={t('Show Avatar')}
            on={settings.showAvatar ?? true}
            onChange={(showAvatar) => setSettings({ showAvatar })}
          />
          <PictureRow
            name={t('Background Image')}
            fileKey="background-image"
            stored={settings.backgroundImageKey}
            onChange={(backgroundImageKey) => setSettings({ backgroundImageKey })}
          >
            {settings.backgroundImageKey && (
              <div className="w-[96px] h-[54px] overflow-hidden rounded flex-none">
                <ImageInStorage storageKey={settings.backgroundImageKey} className="object-cover w-full h-full" />
              </div>
            )}
          </PictureRow>
        </Fold>
        <Fold
          name={t('Formatting in answers')}
          inside={['Markdown', 'LaTeX', 'Mermaid', t('Auto-collapse code blocks'), t('Auto-preview artifacts')]}
        >
          <SwitchRow
            name={t('Markdown Rendering')}
            on={!!settings.enableMarkdownRendering}
            onChange={(enableMarkdownRendering) => setSettings({ enableMarkdownRendering })}
          />
          <SwitchRow
            name={t('LaTeX Rendering (Requires Markdown)')}
            on={!!settings.enableLaTeXRendering}
            onChange={(enableLaTeXRendering) => setSettings({ enableLaTeXRendering })}
          />
          <SwitchRow
            name={t('Mermaid Diagrams & Charts Rendering')}
            on={!!settings.enableMermaidRendering}
            onChange={(enableMermaidRendering) => setSettings({ enableMermaidRendering })}
          />
          <SwitchRow
            name={t('Auto-collapse code blocks')}
            on={!!settings.autoCollapseCodeBlock}
            onChange={(autoCollapseCodeBlock) => setSettings({ autoCollapseCodeBlock })}
          />
          <SwitchRow
            name={t('Auto-preview artifacts')}
            more={t('Automatically render generated artifacts (e.g., HTML with CSS, JS, Tailwind)')}
            on={!!settings.autoPreviewArtifacts}
            onChange={(autoPreviewArtifacts) => setSettings({ autoPreviewArtifacts })}
          />
        </Fold>
      </div>
    </Stack>
  )
}

function Answers({ toFiles }: { toFiles: boolean }) {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s)
  const { setSettings } = settings
  const prompt = settings.defaultPrompt || ''
  return (
    <Stack gap="lg">
      <Part name={t('New chats')}>
        <Textarea
          label={t('Prompt')}
          labelProps={{ fw: 400, mb: 4 }}
          value={prompt}
          autosize
          minRows={2}
          maxRows={12}
          onChange={(e) => setSettings({ defaultPrompt: e.currentTarget.value })}
        />
        {prompt !== getDefaultPrompt() && (
          <Button
            variant="subtle"
            color="chatbox-gray"
            size="compact-xs"
            mt={4}
            onClick={() => setSettings({ defaultPrompt: getDefaultPrompt() })}
          >
            {t('Reset to Default')}
          </Button>
        )}
        <SwitchRow
          name={t('Web search on in new chats')}
          more={t(
            'A new chat starts with web search on. It needs a search provider (Settings → Web Search); you can switch it off in a chat at any time.'
          )}
          on={settings.newChatsWebSearch === true}
          onChange={(newChatsWebSearch) => setSettings({ newChatsWebSearch })}
        />
        <SwitchRow
          name={t('Auto-Generate Chat Titles')}
          on={!!settings.autoGenerateTitle}
          onChange={(autoGenerateTitle) => setSettings({ autoGenerateTitle })}
        />
      </Part>
      <Part name={t('What the model takes into account')}>
        <SwitchRow
          name={t('Working rules')}
          hint={t('Short rules about sources and checking, when the chat has tools')}
          more={t(
            'Short rules about sources and checking, added to the newest message only when the chat has tools that bring in outside text (the web, files, a knowledge base) or an expert. A chat without tools gets none.'
          )}
          on={settings.workingRules !== false}
          onChange={(workingRules) => setSettings({ workingRules })}
        />
        <SwitchRow
          name={t('Hints about tables, diagrams and pictures')}
          more={t(
            'A short hint to the model about when a table, a diagram or a picture makes an answer clearer, and when it does not. Not added to replies sent to Telegram.'
          )}
          on={settings.visualHints !== false}
          onChange={(visualHints) => setSettings({ visualHints })}
        />
        <SwitchRow
          name={t('Pictures from the web in answers')}
          more={t(
            'The model may show pictures of web pages it has read. They are loaded by the app, not by the window (no cookies, no addresses of your own network), and only if their address came from the chat or its sources. Off: only the caption is shown, with a link.'
          )}
          on={settings.webPicturesInAnswers !== false}
          onChange={(webPicturesInAnswers) => setSettings({ webPicturesInAnswers })}
        />
        <SwitchRow
          name={t('Date, time and time zone')}
          on={!!settings.injectDefaultMetadata}
          onChange={(injectDefaultMetadata) => setSettings({ injectDefaultMetadata })}
        />
      </Part>
      <Part name={t('Input box')}>
        <SwitchRow
          name={t('Paste long text as a file')}
          more={t(
            'Pasting long text will automatically insert it as a file, keeping chats clean and reducing token usage with prompt caching.'
          )}
          on={!!settings.pasteLongTextAsAFile}
          onChange={(pasteLongTextAsAFile) => setSettings({ pasteLongTextAsAFile })}
        />
        <SwitchRow
          name={t('Spell Check')}
          on={!!settings.spellCheck}
          onChange={(spellCheck) => setSettings({ spellCheck })}
        />
      </Part>
      <Fold
        name={t('Model parameters')}
        inside={[t('Max Message Count in Context'), t('Temperature'), 'Top P', t('Stream output')]}
      >
        <MaxContextMessageCountSlider
          wrapperProps={{ gap: 'xxs' }}
          labelProps={{ fw: undefined }}
          value={settings.maxContextMessageCount ?? chatSessionSettings().maxContextMessageCount!}
          onChange={(maxContextMessageCount) => setSettings({ maxContextMessageCount })}
        />
        <Parameter
          name={t('Temperature')}
          more={t(
            'Modify the creativity of AI responses; the higher the value, the more random and intriguing the answers become, while a lower value ensures greater stability and reliability.'
          )}
        >
          <SliderWithInput
            value={settings.temperature}
            onChange={(temperature) => setSettings({ temperature })}
            max={2}
          />
        </Parameter>
        <Parameter
          name="Top P"
          more={t(
            'The topP parameter controls the diversity of AI responses: lower values make the output more focused and predictable, while higher values allow for more varied and creative replies.'
          )}
        >
          <SliderWithInput value={settings.topP} onChange={(topP) => setSettings({ topP })} max={1} />
        </Parameter>
        <SwitchRow
          name={t('Stream output')}
          on={settings.stream ?? true}
          onChange={(stream) => setSettings({ stream })}
        />
      </Fold>
      {canChooseReading() && (
        <Fold name={t('Attached files')} inside={[t('PDF and Office files are read by')]} startOpen={toFiles}>
          <AttachedFilesReading />
        </Fold>
      )}
    </Stack>
  )
}

function Memory() {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s)
  const { setSettings } = settings
  const memory = settings.chatMemory ?? 'chat'
  const compacts = settings.autoCompaction ?? true
  const threshold = settings.compactionThreshold ?? 0.6
  return (
    <Stack gap="lg">
      <Part name={t('Earlier conversations')}>
        <ChoiceRow
          name={t('Memory of earlier conversations')}
          hint={t('Where the model may look when you ask "do you remember…"')}
          more={
            memory === 'off'
              ? t('The model sees only what is in its context: the summary and the latest messages.')
              : memory === 'chat'
                ? t(
                    'You always see the whole chat; the model gets a summary and the latest messages. When you ask "do you remember…", it can search and read the earlier part of this chat.'
                  )
                : t(
                    'Also lets the model search your other chats when you ask about something discussed there. The fragments it reads are sent to the model provider like any message.'
                  )
          }
          value={memory}
          options={[
            { value: 'off', label: t('Off') },
            { value: 'chat', label: t('This chat') },
            { value: 'all', label: t('All chats') },
          ]}
          onChange={(chatMemory) => setSettings({ chatMemory })}
        />
      </Part>
      <Part name={t('Notes and books')}>
        <SwitchRow
          name={t('Let the model search my notes')}
          more={t(
            'The model gets tools to search and read your notes, both the ones saved in the app and the ones in the notes folder, when you refer to them. With a notes folder it can also create and edit notes there, asking you each time. What it reads is sent to the model provider like any message. Off by default.'
          )}
          on={settings.notesForModel === true}
          onChange={(notesForModel) => setSettings({ notesForModel })}
        />
        <SwitchRow
          name={t('Let the model see my highlights')}
          hint={t('In books and documents, with your notes on them')}
          more={t(
            'In a chat about a book, the model gets a tool to read the words you highlighted with the text around them and your notes on them (and the same for documents of the notes folder, when it may search them). What it reads is sent to the model provider like any message. Off by default.'
          )}
          on={settings.highlightsForModel === true}
          onChange={(highlightsForModel) => setSettings({ highlightsForModel })}
        />
        {platform.type === 'desktop' && (
          <>
            <FolderRow
              name={t('Notes folder')}
              more={t(
                'A folder with .md and .txt files (for example an iA Writer library) becomes a second list on the Notes page, next to the notes kept in Rebox. Rebox only reads, edits and creates note files there; deleting moves a note to the trash. The files stay yours.'
              )}
              {...folderWords(t)}
              folder={settings.notesFolder}
              onChoose={async () => {
                const res = await notesFolder.choose()
                if (!res.canceled) setSettings({ notesFolder: res.path })
              }}
              onStop={() => setSettings({ notesFolder: undefined })}
            />
            <FolderRow
              name={t('Books folder')}
              more={t(
                'The EPUB and PDF books of this folder (and of its folders) are listed on the Books page. Rebox only reads them. The files stay yours.'
              )}
              {...folderWords(t)}
              folder={settings.booksFolder}
              onChoose={async () => {
                const res = await books.chooseFolder()
                if (!res.canceled) setSettings({ booksFolder: res.path })
              }}
              onStop={() => setSettings({ booksFolder: undefined })}
            />
          </>
        )}
      </Part>
      <Part name={t('Long chats')}>
        <SwitchRow
          name={t('Auto Compaction')}
          hint={t('The older part becomes a summary for the model; you still see all of it')}
          more={t(
            'Automatically summarize and compact conversation history when context size exceeds the threshold, preserving key information while reducing token usage.'
          )}
          on={compacts}
          onChange={(autoCompaction) => setSettings({ autoCompaction })}
        />
      </Part>
      <div>
        <Fold
          name={t('How to compact')}
          inside={[
            t('Compaction Threshold'),
            t('Latest exchanges kept word for word'),
            t('Keep tool results only for the current turn'),
          ]}
        >
          <SliderRow
            name={t('Compaction Threshold')}
            hint={
              threshold <= 0.5
                ? t('Cost Priority: Compacts early to save tokens, may lose some context')
                : threshold >= 0.8
                  ? t('Context Priority: Preserves more context, uses more tokens')
                  : t('Balanced: Good balance between cost and context preservation')
            }
            more={t(
              'The percentage of context window usage that triggers automatic compaction. Lower values save tokens but may lose context earlier.'
            )}
            value={threshold}
            min={0.4}
            max={0.9}
            step={0.05}
            show={(v) => `${Math.round(v * 100)}%`}
            disabled={!compacts}
            onChange={(compactionThreshold) => setSettings({ compactionThreshold })}
          />
          <SliderRow
            name={t('Latest exchanges kept word for word')}
            more={t(
              'After a compaction the last exchanges (a request and its answer) stay as they are, so the style of the conversation and what "this" refers to carry over. Only what is before them is summarized. A new chapter starts the same way: with the last exchanges of the chapter before it. 0: summarize everything, and start a new chapter from nothing.'
            )}
            value={settings.compactionKeepExchanges ?? 2}
            min={0}
            max={5}
            step={1}
            show={String}
            onChange={(compactionKeepExchanges) => setSettings({ compactionKeepExchanges })}
          />
          <SwitchRow
            name={t('Keep tool results only for the current turn')}
            more={t(
              'Large results of tools (files read, search, MCP) are sent only in the turn they were produced, then replaced with a short note. Saves context and speeds up long chats; the model keeps what it said about them.'
            )}
            on={(settings.toolResultsInHistory ?? 'turn') === 'turn'}
            onChange={(on) => setSettings({ toolResultsInHistory: on ? 'turn' : 'always' })}
          />
        </Fold>
        <Fold name={t('For a model trained on your notes')} inside={[t('Notes as a model trained on them expects')]}>
          <SwitchRow
            name={t('Notes as a model trained on them expects')}
            more={t(
              'The tools of the shared-notes protocol instead of the usual notes tools: search and read the notes folder and the notes saved in the app, in the words a model trained on your notes learned (the same in Hermes). Writing notes is not offered then. Turn it on when you use such a model; new chats only.'
            )}
            on={settings.notesProtocol === true}
            disabled={settings.notesForModel !== true}
            onChange={(notesProtocol) => setSettings({ notesProtocol })}
          />
        </Fold>
      </div>
    </Stack>
  )
}

const folderWords = (t: (key: string) => string) => ({
  none: t('Not chosen'),
  choose: t('Choose a folder'),
  change: t('Change folder'),
  stop: t('Stop using it'),
})

/** A number of the model with a slider as wide as the page */
const Parameter: FC<{ name: string; more: string | null; children: ReactNode }> = ({ name, more, children }) => (
  <Stack gap="xxs" mt="sm">
    <Flex align="center" gap="xs">
      <Text size="sm">{name}</Text>
      <Tooltip
        label={more}
        withArrow
        maw={320}
        className="!whitespace-normal"
        zIndex={3000}
        events={{ hover: true, focus: true, touch: true }}
      >
        <ScalableIcon icon={IconInfoCircle} size={16} className="text-chatbox-tint-tertiary" />
      </Tooltip>
    </Flex>
    {children}
  </Stack>
)

const PictureRow: FC<{
  name: string
  /** the name it is stored under */
  fileKey: string
  stored?: string
  onChange: (key: string | undefined) => void
  /** what it looks like now */
  children: ReactNode
}> = ({ name, fileKey, stored, onChange, children }) => {
  const { t } = useTranslation()
  return (
    <OtherRow name={name} more={t('Support jpg or png file smaller than 5MB')}>
      <Flex align="center" gap="xs">
        {children}
        {stored && (
          <Button size="xs" variant="subtle" color="chatbox-gray" onClick={() => onChange(undefined)}>
            {t('Remove')}
          </Button>
        )}
        <FileButton
          accept="image/png,image/jpeg"
          onChange={(file) => {
            if (!file) return
            if (file.size > MAX_IMAGE_SIZE) {
              addToast(t('Support jpg or png file smaller than 5MB'))
              return
            }
            const key = StorageKeyGenerator.picture(fileKey)
            handleImageInputAndSave(
              file,
              key,
              () => onChange(key),
              (k, v) => storage.setBlob(k, v)
            )
          }}
        >
          {(props) => (
            <Button {...props} size="xs" variant="light">
              {t('Upload')}
            </Button>
          )}
        </FileButton>
      </Flex>
    </OtherRow>
  )
}
