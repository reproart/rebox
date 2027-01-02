import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Collapse,
  Flex,
  Loader,
  Modal,
  Paper,
  PasswordInput,
  Progress,
  Radio,
  Select,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core'
import { VOICE_LANGUAGES } from '@shared/voice'
import {
  CHATGPT_PROVIDER,
  chatgptSignInPatch,
  deepseekKeyPatch,
  type ModelChoice,
  OPENROUTER_PROVIDER,
  openrouterChoices,
  priceLabel,
  speechLanguageFor,
  type WelcomeApplied,
} from '@shared/welcome'
import { IconCheck, IconExternalLink, IconPlayerPlay, IconX } from '@tabler/icons-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import WindowControls from '@/components/layout/WindowControls'
import { BackupImport } from '@/components/settings/BackupImport'
import { ChatGptSignIn } from '@/components/welcome/ChatGptSignIn'
import { addSharedFolder, removeSharedFolder } from '@/packages/mcp/files'
import { applyWelcomePatch, currentWelcomeView } from '@/packages/welcome/apply'
import { checkKey, fetchOpenRouterModels, type KeyCheck } from '@/packages/welcome/keys'
import {
  cancelResource,
  isBusy,
  pendingResources,
  RESOURCES,
  type ResourceId,
  type ResourceState,
  readResourceStates,
  startResource,
} from '@/packages/welcome/resources'
import { sendTestMessage, type TestResult } from '@/packages/welcome/test-message'
import platform from '@/platform'
import { onboardingStore } from '@/stores/onboardingStore'
import { settingsStore, useSettingsStore } from '@/stores/settingsStore'
import { navigateToSettings } from '@/modals/Settings'

export const Route = createFileRoute('/welcome')({
  component: WelcomePage,
})

type StepId = 'welcome' | 'keys' | 'model' | 'test' | 'resources' | 'tools' | 'done'

const PROVIDER_NAMES: Record<string, string> = {
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  [CHATGPT_PROVIDER]: 'ChatGPT',
}
const providerName = (id: string) => PROVIDER_NAMES[id] ?? id

const KEY_PAGES = { deepseek: 'https://platform.deepseek.com/api_keys', openrouter: 'https://openrouter.ai/keys' }

type KeyState = 'idle' | 'checking' | 'ok' | 'invalid' | 'network' | 'empty'
type KeyBox = { value: string; state: KeyState }

function WelcomePage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const desktop = platform.type === 'desktop'
  const settings = useSettingsStore((s) => s)
  const [applied, setApplied] = useState<WelcomeApplied[]>([])
  const [keys, setKeys] = useState<{ deepseek: KeyBox; openrouter: KeyBox }>({
    deepseek: { value: '', state: 'idle' },
    openrouter: { value: '', state: 'idle' },
  })
  const [choices, setChoices] = useState<{ suggested: ModelChoice[]; all: ModelChoice[]; loaded: boolean }>({
    suggested: [],
    all: [],
    loaded: false,
  })
  const [pickedModel, setPickedModel] = useState<string | null>(null)
  const [test, setTest] = useState<'idle' | 'running' | TestResult>('idle')
  const [showRestore, setShowRestore] = useState(false)
  const [wanted, setWanted] = useState<Record<ResourceId, boolean>>({ voice: true, embeddings: true, kiwix: true })
  const [resources, setResources] = useState<ResourceState[]>([])
  const [started, setStarted] = useState(false)
  /** "Next" was pressed with chosen resources that are not downloaded: asks what to do */
  const [askDownload, setAskDownload] = useState(false)

  const hasDefaultModel = !!settings.defaultChatModel
  const openrouterOk = keys.openrouter.state === 'ok'

  const steps = useMemo<StepId[]>(() => {
    const list: StepId[] = ['welcome', 'keys']
    if (openrouterOk && (!hasDefaultModel || settings.defaultChatModel?.provider === OPENROUTER_PROVIDER))
      list.push('model')
    if (hasDefaultModel) list.push('test')
    if (desktop) list.push('resources')
    list.push('tools', 'done')
    return list
  }, [openrouterOk, hasDefaultModel, settings.defaultChatModel?.provider, desktop])

  const [stepId, setStepId] = useState<StepId>(() => {
    const saved = onboardingStore.getState().step as StepId | undefined
    return saved && ['welcome', 'keys', 'model', 'test', 'resources', 'tools', 'done'].includes(saved)
      ? saved
      : 'welcome'
  })
  const index = Math.max(0, steps.indexOf(stepId))
  const go = useCallback((id: StepId) => {
    setStepId(id)
    onboardingStore.getState().setStep(id)
  }, [])
  const next = () => go(steps[Math.min(steps.length - 1, index + 1)])
  const back = () => go(steps[Math.max(0, index - 1)])
  const finish = () => {
    onboardingStore.getState().markCompleted()
    void navigate({ to: '/', replace: true })
  }

  // keys that are already in the settings (a setup run again) show as done
  useEffect(() => {
    const has = (p: string) => !!settings.providers?.[p]?.apiKey
    setKeys((k) => ({
      deepseek: k.deepseek.state === 'idle' && has('deepseek') ? { value: '', state: 'ok' } : k.deepseek,
      openrouter: k.openrouter.state === 'idle' && has('openrouter') ? { value: '', state: 'ok' } : k.openrouter,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const record = (more: WelcomeApplied[]) =>
    setApplied((prev) => [...prev.filter((a) => !more.some((m) => JSON.stringify(m) === JSON.stringify(a))), ...more])

  const verify = async (provider: 'deepseek' | 'openrouter') => {
    const value = keys[provider].value
    setKeys((k) => ({ ...k, [provider]: { ...k[provider], state: 'checking' } }))
    const res = await checkKey(provider, value)
    if (!res.ok) {
      setKeys((k) => ({ ...k, [provider]: { ...k[provider], state: res.reason } }))
      return
    }
    setKeys((k) => ({ ...k, [provider]: { value: '', state: 'ok' } }))
    if (provider === 'deepseek') {
      const patch = deepseekKeyPatch(currentWelcomeView(), value.trim())
      applyWelcomePatch(patch)
      record(patch.applied)
    } else {
      applyWelcomePatch({ apiKey: { provider: OPENROUTER_PROVIDER, key: value.trim() }, applied: [] })
      record([{ kind: 'key', provider: OPENROUTER_PROVIDER }])
    }
  }

  // the models of OpenRouter are fetched live when the step is reached
  useEffect(() => {
    if (stepId !== 'model' || choices.loaded) return
    let alive = true
    void fetchOpenRouterModels().then((list) => alive && setChoices({ ...openrouterChoices(list), loaded: true }))
    return () => {
      alive = false
    }
  }, [stepId, choices.loaded])

  const useModel = () => {
    if (!pickedModel) return next()
    applyWelcomePatch({ defaultChatModel: { provider: OPENROUTER_PROVIDER, model: pickedModel }, applied: [] })
    record([{ kind: 'default-model', provider: OPENROUTER_PROVIDER, model: pickedModel }])
    next()
  }

  const runTest = async () => {
    setTest('running')
    setTest(await sendTestMessage())
  }

  // downloads: their state is read when the step is reached, and while something downloads
  const refreshResources = useCallback(async () => setResources(await readResourceStates()), [])
  useEffect(() => {
    if (stepId !== 'resources') return
    void refreshResources()
  }, [stepId, refreshResources])
  // a model that is downloaded and being made ready is still on its way: the page keeps looking until it is installed
  const downloading = resources.some(isBusy)
  const timer = useRef<ReturnType<typeof setInterval>>()
  useEffect(() => {
    if (stepId !== 'resources' || !downloading) return
    timer.current = setInterval(() => void refreshResources(), 800)
    return () => clearInterval(timer.current)
  }, [stepId, downloading, refreshResources])

  const startDownloads = async () => {
    setStarted(true)
    if (wanted.voice && !settings.voice?.language) {
      // speech recognition expects the language of the interface unless told otherwise
      const code = speechLanguageFor(
        i18n.language,
        VOICE_LANGUAGES.map((l) => l.code)
      )
      if (code) settingsStore.setState((s) => ({ voice: { ...s.voice, language: code } }))
    }
    for (const r of RESOURCES) {
      const state = resources.find((x) => x.id === r.id)
      if (wanted[r.id] && state && state.state !== 'installed' && !isBusy(state) && state.state !== 'unsupported') {
        await startResource(r.id).catch(() => undefined)
      }
    }
    await refreshResources()
  }

  const folders = settings.mcp?.fileAccess?.folders ?? []
  const totalMb = RESOURCES.filter((r) => {
    const s = resources.find((x) => x.id === r.id)
    return wanted[r.id] && s && s.state !== 'installed' && s.state !== 'unsupported'
  }).reduce((n, r) => n + r.mb, 0)
  /** chosen and still to be downloaded: nothing starts by itself when the user presses Next */
  const pending = pendingResources(resources, wanted)
  const pendingMb = pending.reduce((n, r) => n + r.mb, 0)

  const label = (r: ResourceId) =>
    ({
      voice: t('Voice input (Whisper base)'),
      embeddings: t('Offline search model for knowledge bases'),
      kiwix: t('Offline libraries engine'),
    })[r]
  const hint = (r: ResourceId) =>
    ({
      voice: t('Speech to text on this computer: the microphone in the chat and voice messages in Telegram.'),
      embeddings: t('Lets knowledge bases be searched by meaning without sending your files anywhere.'),
      kiwix: t('Reads offline libraries (Wikipedia and the like) that you add later.'),
    })[r]

  const appliedLine = (a: WelcomeApplied): string => {
    switch (a.kind) {
      case 'key':
        return t('The {{provider}} key is saved.', { provider: providerName(a.provider) })
      case 'sign-in':
        return t('Signed in with {{provider}}.', { provider: providerName(a.provider) })
      case 'default-model':
        return t('Default model: {{model}} ({{provider}}).', { model: a.model, provider: providerName(a.provider) })
      case 'title-model':
        return t('Chat titles are made by {{model}}.', { model: a.model })
      case 'web-search':
        return t('Web search: {{provider}}.', { provider: providerName(a.provider) })
      case 'new-chat-search':
        return t('Web search is on in new chats.')
    }
  }

  const keyBadge = (box: KeyBox): ReactNode => {
    if (box.state === 'checking') return <Loader size="xs" />
    if (box.state === 'ok')
      return (
        <Badge color="green" variant="light" leftSection={<IconCheck size={12} />}>
          {t('The key works')}
        </Badge>
      )
    if (box.state === 'invalid')
      return (
        <Text size="xs" c="red">
          {t('The provider does not accept this key.')}
        </Text>
      )
    if (box.state === 'network')
      return (
        <Text size="xs" c="red">
          {t('Could not reach the provider. Check the network and try again.')}
        </Text>
      )
    return null
  }

  const keyField = (provider: 'deepseek' | 'openrouter', title: string, hintText: string) => (
    <Paper withBorder radius="md" p="sm">
      <Flex justify="space-between" align="center" mb={4}>
        <Text fw={600}>{title}</Text>
        <Anchor size="xs" href={KEY_PAGES[provider]} target="_blank" rel="noreferrer">
          {t('Get a key')} <IconExternalLink size={11} style={{ verticalAlign: 'middle' }} />
        </Anchor>
      </Flex>
      <Text size="xs" c="chatbox-tertiary" mb={6}>
        {hintText}
      </Text>
      <Flex gap="xs" align="center">
        <PasswordInput
          flex={1}
          placeholder="sk-…"
          value={keys[provider].value}
          autoComplete="off"
          onChange={(e) => {
            const value = e.currentTarget.value
            setKeys((k) => ({ ...k, [provider]: { value, state: k[provider].state === 'ok' ? 'ok' : 'idle' } }))
          }}
          onBlur={() => {
            if (keys[provider].value.trim() && keys[provider].state !== 'checking') void verify(provider)
          }}
        />
        <Button
          variant="light"
          disabled={!keys[provider].value.trim() || keys[provider].state === 'checking'}
          onClick={() => void verify(provider)}
        >
          {t('Check')}
        </Button>
      </Flex>
      <div className="mt-1 min-h-5">{keyBadge(keys[provider])}</div>
    </Paper>
  )

  let body: ReactNode = null
  let title = ''
  switch (stepId) {
    case 'welcome':
      title = t('Welcome to Rebox')
      body = (
        <Stack gap="sm">
          <Text>
            {t(
              'A short setup: a model to talk to, and the offline resources. Every step can be skipped, nothing is required, and you can run it again from Settings → General Settings → Data.'
            )}
          </Text>
          <Text size="sm" c="chatbox-tertiary">
            {t('Keys stay on this computer and go only to the provider you chose.')}
          </Text>
          <Flex gap="xs" wrap="wrap">
            <Button onClick={next}>{t('Start')}</Button>
            <Button variant="light" onClick={() => setShowRestore((v) => !v)}>
              {t('Restore from a backup')}
            </Button>
          </Flex>
          <Collapse in={showRestore}>
            <Paper withBorder radius="md" p="sm">
              <BackupImport />
            </Paper>
          </Collapse>
        </Stack>
      )
      break
    case 'keys':
      title = t('Connect a model')
      body = (
        <Stack gap="sm">
          <Text size="sm" c="chatbox-tertiary">
            {t('One of these is enough; you can add the others any time.')}
          </Text>
          <ChatGptSignIn
            onSignedIn={() => {
              const patch = chatgptSignInPatch(currentWelcomeView())
              applyWelcomePatch(patch)
              record(patch.applied)
            }}
          />
          {keyField(
            'deepseek',
            'DeepSeek',
            t('Cheap and fast. With this key Rebox sets the fast model and DeepSeek web search for you.')
          )}
          {keyField(
            'openrouter',
            'OpenRouter',
            t('One key for models of many vendors; you choose the model on the next step.')
          )}
          <Text size="xs" c="chatbox-tertiary">
            {t('Other providers (OpenAI with a key, Anthropic, local models…) are in Settings → Model Provider.')}{' '}
            <Anchor size="xs" onClick={() => navigateToSettings('/provider')}>
              {t('Open')}
            </Anchor>
          </Text>
        </Stack>
      )
      break
    case 'model':
      title = t('Choose a model')
      body = (
        <Stack gap="sm">
          <Text size="sm" c="chatbox-tertiary">
            {t(
              'The newest models of the well-known vendors, from the live list of OpenRouter. The price is per million tokens, in / out.'
            )}
          </Text>
          {!choices.loaded ? (
            <Loader size="sm" />
          ) : choices.suggested.length === 0 ? (
            <Alert color="yellow">
              {t('The list could not be loaded. You can choose a model later in Settings → Default Models.')}
            </Alert>
          ) : (
            <Radio.Group value={pickedModel} onChange={setPickedModel}>
              <Stack gap={6}>
                {choices.suggested.map((c) => (
                  <Radio
                    key={c.id}
                    value={c.id}
                    label={
                      <Flex gap="xs" wrap="wrap" align="baseline">
                        <Text size="sm" fw={500}>
                          {c.name}
                        </Text>
                        <Text size="xs" c="chatbox-tertiary">
                          {c.vendor}
                          {c.contextLength ? ` · ${Math.round(c.contextLength / 1000)}k` : ''}
                          {priceLabel(c) ? ` · ${priceLabel(c)}` : ''}
                        </Text>
                      </Flex>
                    }
                  />
                ))}
              </Stack>
            </Radio.Group>
          )}
          {choices.all.length > 0 && (
            <Select
              label={t('Or any other model')}
              searchable
              clearable
              value={choices.suggested.some((c) => c.id === pickedModel) ? null : pickedModel}
              data={choices.all.map((c) => ({ value: c.id, label: c.id }))}
              onChange={setPickedModel}
            />
          )}
        </Stack>
      )
      break
    case 'test':
      title = t('Check that it works')
      body = (
        <Stack gap="sm">
          <Text size="sm">
            {t(
              'Rebox will ask the model for a short greeting, in a chat of its own, to check the access, the model and the network.'
            )}
          </Text>
          <Flex gap="xs" align="center">
            <Button
              leftSection={<IconPlayerPlay size={14} />}
              variant="light"
              loading={test === 'running'}
              onClick={() => void runTest()}
            >
              {t('Send a test message')}
            </Button>
          </Flex>
          {test !== 'idle' && test !== 'running' && test.ok && (
            <Alert color="green" icon={<IconCheck size={16} />}>
              {test.text || t('The model answered.')}
            </Alert>
          )}
          {test !== 'idle' && test !== 'running' && !test.ok && (
            <Alert color="red" icon={<IconX size={16} />}>
              {test.error}
            </Alert>
          )}
        </Stack>
      )
      break
    case 'resources':
      title = t('Offline resources')
      body = (
        <Stack gap="sm">
          <Text size="sm" c="chatbox-tertiary">
            {t(
              'Choose what to download, then press "Download selected": nothing is downloaded until you do. Once started, the downloads go on in the background when you move on, and can be repeated in the settings.'
            )}
          </Text>
          {RESOURCES.map((r) => {
            const s = resources.find((x) => x.id === r.id)
            if (s?.state === 'unsupported') return null
            const pct = s?.total ? Math.round(((s.received ?? 0) / s.total) * 100) : 0
            return (
              <Paper key={r.id} withBorder radius="md" p="sm">
                <Flex gap="sm" align="flex-start">
                  <Checkbox
                    mt={2}
                    checked={wanted[r.id] && s?.state !== 'installed'}
                    disabled={s?.state === 'installed' || (s ? isBusy(s) : false)}
                    onChange={(e) => setWanted((w) => ({ ...w, [r.id]: e.currentTarget.checked }))}
                  />
                  <div className="flex-1">
                    <Flex justify="space-between" gap="xs">
                      <Text size="sm" fw={500}>
                        {label(r.id)}
                      </Text>
                      <Text size="xs" c="chatbox-tertiary">
                        {r.mb} MB
                      </Text>
                    </Flex>
                    <Text size="xs" c="chatbox-tertiary">
                      {hint(r.id)}
                    </Text>
                    {s?.state === 'installed' && (
                      <Badge mt={4} color="green" variant="light">
                        {t('Installed')}
                      </Badge>
                    )}
                    {s?.state === 'downloading' && (
                      <Flex gap="xs" align="center" mt={4}>
                        <Progress flex={1} value={pct} size="sm" />
                        <Text size="xs">{pct}%</Text>
                        <Anchor size="xs" onClick={() => void cancelResource(r.id).then(refreshResources)}>
                          {t('cancel')}
                        </Anchor>
                      </Flex>
                    )}
                    {s?.state === 'converting' && (
                      <Flex gap="xs" align="center" mt={4}>
                        <Loader size={12} />
                        <Text size="xs">{t('Downloaded; getting the model ready…')}</Text>
                      </Flex>
                    )}
                    {s?.state === 'error' && (
                      <Text size="xs" c="red" mt={4}>
                        {s.error || t('The download failed.')}
                      </Text>
                    )}
                  </div>
                </Flex>
              </Paper>
            )
          })}
          <Flex gap="xs" align="center">
            {/* the button that does the work stands out while there is something to download: Next does not do it */}
            <Button
              variant={pending.length > 0 ? 'filled' : 'light'}
              disabled={totalMb === 0 || downloading}
              onClick={() => void startDownloads()}
            >
              {started && downloading ? t('Downloading…') : t('Download selected ({{mb}} MB)', { mb: totalMb })}
            </Button>
            {totalMb > 100 && (
              <Text size="xs" c="chatbox-tertiary">
                {t('A large download: mind a metered connection.')}
              </Text>
            )}
          </Flex>
        </Stack>
      )
      break
    case 'tools':
      title = t('A few choices')
      body = (
        <Stack gap="md">
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('A folder the model may work with')}
            </Text>
            <Text size="xs" c="chatbox-tertiary">
              {t(
                'It can read and search the files in it, and edit them if you allow it, always asking you first. You can add or change folders any time from the folder button at the bottom of the sidebar.'
              )}
            </Text>
            {folders.map((f) => (
              <Flex key={f} gap="xs" align="center">
                <Text size="xs" flex={1} truncate="start">
                  <bdi>{f}</bdi>
                </Text>
                <Anchor size="xs" onClick={() => removeSharedFolder(f)}>
                  {t('Remove')}
                </Anchor>
              </Flex>
            ))}
            <div>
              <Button size="xs" variant="light" onClick={() => void addSharedFolder()}>
                {t('Add folder')}
              </Button>
            </div>
          </Stack>
          <Switch
            label={t('Web search on in new chats')}
            description={t(
              'Needs a search provider; DeepSeek search is set if you entered its key. You can switch it off in any chat.'
            )}
            checked={settings.newChatsWebSearch === true}
            onChange={(e) => settingsStore.setState({ newChatsWebSearch: e.currentTarget.checked })}
          />
          <Switch
            label={t('Background network requests')}
            description={t(
              'Checking for updates and loading the lists of models. Off: Rebox contacts the network only when you ask it to.'
            )}
            checked={settings.backgroundNetwork !== false}
            onChange={(e) => settingsStore.setState({ backgroundNetwork: e.currentTarget.checked })}
          />
        </Stack>
      )
      break
    case 'done':
      title = t('You are set')
      body = (
        <Stack gap="md">
          {applied.length > 0 && (
            <Paper withBorder radius="md" p="sm">
              <Text size="sm" fw={500} mb={4}>
                {t('What was set')}
              </Text>
              {applied.map((a) => (
                <Text key={JSON.stringify(a)} size="sm">
                  • {appliedLine(a)}
                </Text>
              ))}
              <Text size="xs" c="chatbox-tertiary" mt={4}>
                {t('All of it can be changed in Settings.')}
              </Text>
            </Paper>
          )}
          <div>
            <Text size="sm" fw={500} mb={4}>
              {t('What else is here')}
            </Text>
            <Stack gap={4}>
              <Text size="sm">
                <Anchor onClick={() => navigateToSettings('/telegram')}>Telegram</Anchor> —{' '}
                {t('talk to a chat from your phone.')}
              </Text>
              <Text size="sm">
                <Anchor onClick={() => void navigate({ to: '/tasks' })}>{t('Tasks')}</Anchor> —{' '}
                {t('questions Rebox asks by itself at a time you choose.')}
              </Text>
              <Text size="sm">
                <Anchor onClick={() => void navigate({ to: '/notes' })}>{t('Notes')}</Anchor> —{' '}
                {t('keep what you select in an answer.')}
              </Text>
              <Text size="sm">
                <Anchor onClick={() => navigateToSettings('/local-api')}>{t('Local API')}</Anchor> —{' '}
                {t('let programs on this computer use your chats.')}
              </Text>
              <Text size="sm">
                <Anchor onClick={() => void navigate({ to: '/manual' })}>{t('Help')}</Anchor> — {t('the manual.')}
              </Text>
            </Stack>
          </div>
          <div>
            <Button onClick={finish}>{t('Start chatting')}</Button>
          </div>
        </Stack>
      )
      break
  }

  return (
    <div className="h-full flex flex-col">
      {/* the window has no frame of its own: the bar to drag it by and the window buttons */}
      <Flex
        align="center"
        justify="flex-end"
        h={platform.type === 'desktop' ? 40 : 0}
        className="flex-none title-bar app-titlebar px-4"
      >
        <WindowControls className="-mr-4 ml-2" />
      </Flex>
      <div className="flex-1 overflow-y-auto">
        <Stack className="max-w-2xl mx-auto w-full" p="lg" gap="md">
          <Flex justify="space-between" align="center">
            <Text size="xs" c="chatbox-tertiary">
              {t('Step {{n}} of {{total}}', { n: index + 1, total: steps.length })}
            </Text>
            {stepId !== 'done' && (
              <Anchor size="xs" onClick={finish}>
                {t('Skip setup')}
              </Anchor>
            )}
          </Flex>
          <Title order={3}>{title}</Title>
          {body}
          {stepId !== 'welcome' && stepId !== 'done' && (
            <Flex justify="space-between" gap="xs" mt="sm">
              <Button variant="subtle" onClick={back}>
                {t('Back')}
              </Button>
              <Flex gap="xs">
                <Button variant="subtle" onClick={next}>
                  {t('Skip')}
                </Button>
                <Button
                  // on the downloads step, with something chosen and not started, "Download selected" is the main button
                  variant={stepId === 'resources' && pending.length > 0 ? 'light' : 'filled'}
                  onClick={
                    stepId === 'model'
                      ? useModel
                      : stepId === 'resources' && pending.length > 0
                        ? () => setAskDownload(true)
                        : next
                  }
                >
                  {t('Next')}
                </Button>
              </Flex>
            </Flex>
          )}
        </Stack>
      </div>
      <Modal
        opened={askDownload}
        onClose={() => setAskDownload(false)}
        title={t('Download the chosen resources?')}
        centered
        size="sm"
      >
        <Stack gap="sm">
          <Text size="sm">
            {t(
              'You chose {{mb}} MB of offline resources, but nothing is downloaded yet: "Next" does not start the download.',
              { mb: pendingMb }
            )}
          </Text>
          <Text size="xs" c="chatbox-tertiary">
            {pending.map((r) => `${label(r.id)} (${r.mb} MB)`).join(', ')}
          </Text>
          <Flex gap="xs" justify="flex-end" wrap="wrap">
            <Button
              variant="subtle"
              onClick={() => {
                setAskDownload(false)
                next()
              }}
            >
              {t('Continue without downloading')}
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setAskDownload(false)
                void startDownloads().then(() => next())
              }}
            >
              {t('Download and continue')}
            </Button>
          </Flex>
        </Stack>
      </Modal>
    </div>
  )
}
