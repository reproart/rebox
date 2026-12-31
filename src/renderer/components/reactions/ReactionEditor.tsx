import {
  Button,
  Collapse,
  Flex,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core'
import {
  checkTopicFilter,
  POST_SCRIPT_HELP,
  PRE_SCRIPT_HELP,
  type Reaction,
  type ReactionInput,
  reactionInputError,
} from '@shared/reactions'
import { displayName } from '@shared/tags'
import { IconChevronDown, IconChevronRight, IconDeviceFloppy, IconFlask } from '@tabler/icons-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useMyCopilots } from '@/hooks/useCopilots'
import { reactionsApi, type TestStep } from '@/hooks/useReactions'
import { useAllSessionMeta } from '@/stores/chatStore'

const mono = { input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }

/** The card in which a reaction is made or changed: what it listens to, the steps, where the result goes */
export function ReactionEditor(props: {
  reaction?: Reaction
  telegramConnected: boolean
  onSave: (input: ReactionInput) => Promise<string | null>
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const { copilots } = useMyCopilots()
  const chats = useAllSessionMeta(true)
  const chatOptions = useMemo(
    () =>
      (chats ?? [])
        .filter((c) => !c.hidden && c.type !== 'picture')
        .map((c) => ({ value: c.id, label: displayName(c.name) || t('Untitled') })),
    [chats, t]
  )
  const r = props.reaction
  const [name, setName] = useState(r?.name ?? '')
  const [topic, setTopic] = useState(r?.topic ?? '')
  const [reads, setReads] = useState((r?.reads ?? []).join('\n'))
  const [pre, setPre] = useState(r?.pre ?? '')
  const [prompt, setPrompt] = useState(r?.prompt ?? '')
  const [post, setPost] = useState(r?.post ?? '')
  const [where, setWhere] = useState<'new' | 'chat'>(r?.chatId ? 'chat' : 'new')
  const [chatId, setChatId] = useState<string | null>(r?.chatId ?? null)
  const [copilotId, setCopilotId] = useState<string | null>(r?.copilotId ?? null)
  const [trusted, setTrusted] = useState(r?.trusted ?? false)
  const [telegram, setTelegram] = useState(r?.delivery.telegram ?? false)
  const [notify, setNotify] = useState(r?.delivery.notify ?? !r)
  const [mqttTopic, setMqttTopic] = useState(r?.delivery.mqttTopic ?? '')
  const [cooldown, setCooldown] = useState<number | string>(r?.cooldown ?? 0)
  const [onlyChanges, setOnlyChanges] = useState(r?.onlyChanges ?? false)
  const [help, setHelp] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sample, setSample] = useState('')
  const [sampleTopic, setSampleTopic] = useState('')
  const [steps, setSteps] = useState<TestStep[]>()
  const [startState, setStartState] = useState('')
  const [testError, setTestError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const usesState = /\bstate\b/.test(`${pre} ${post}`)

  const readList = reads
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean)
  const input: ReactionInput = {
    name,
    topic,
    reads: readList,
    pre,
    prompt,
    post,
    copilotId: copilotId ?? undefined,
    chatId: where === 'chat' ? (chatId ?? undefined) : undefined,
    trusted,
    delivery: { telegram: telegram && props.telegramConnected, notify, mqttTopic: mqttTopic.trim() || undefined },
    cooldown: Number(cooldown) || 0,
    onlyChanges,
  }
  const problem = reactionInputError(input) ?? (where === 'chat' && !chatId ? t('Choose a chat') : null)
  const topicError = topic.trim() ? (checkTopicFilter(topic) as { ok: boolean; error?: string }) : { ok: true }

  const test = async () => {
    const concrete = sampleTopic.trim() || topic.replace(/\/#$/, '/test').replace(/\+/g, 'test')
    const state = usesState && startState.trim() ? jsonObject(startState) : undefined
    if (state === null) return setTestError(t('The state must be a JSON object, like {"on": true}.'))
    setTestError(null)
    const [first = '', ...more] = sampleMessages(sample)
    setTesting(true)
    try {
      setSteps(
        await reactionsApi.test(
          { topic, reads: readList, pre, prompt, post, delivery: input.delivery },
          { topic: concrete, payload: first, id: r?.id, state, more: more.map((payload) => ({ payload })) }
        )
      )
    } finally {
      setTesting(false)
    }
  }

  return (
    <Paper withBorder radius="md" p="sm" data-testid="reaction-editor">
      <Stack gap="xs">
        <TextInput label={t('Name')} value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
        <TextInput
          label={t('MQTT topic')}
          description={t('+ stands for one level, # for everything below: home/+/temperature, servers/#')}
          placeholder="home/+/temperature"
          value={topic}
          error={topicError.ok ? undefined : topicError.error}
          onChange={(e) => setTopic(e.currentTarget.value)}
        />
        <Textarea
          label={t('Also read')}
          description={t(
            'Topics whose last message the scripts get as topics[…], one a line (+ and # allowed): a mode, a setpoint, another sensor. The broker’s retained messages are there from the start. These topics do not start the reaction.'
          )}
          placeholder={'home/mode\nhome/boiler/setpoint'}
          autosize
          minRows={1}
          maxRows={6}
          styles={mono}
          value={reads}
          onChange={(e) => setReads(e.currentTarget.value)}
        />
        <Flex align="center" gap={4} className="cursor-pointer" onClick={() => setHelp((h) => !h)}>
          <ScalableIcon icon={help ? IconChevronDown : IconChevronRight} size={12} />
          <Text size="xs" c="chatbox-tertiary">
            {t('How the scripts work')}
          </Text>
        </Flex>
        <Collapse in={help}>
          <Text size="xs" c="chatbox-tertiary" className="whitespace-pre-wrap" ff="monospace">
            {`${PRE_SCRIPT_HELP}\n\n${POST_SCRIPT_HELP}`}
          </Text>
        </Collapse>
        <Textarea
          label={t('Before the model (script)')}
          description={t('JavaScript in a sandbox without files and network. Empty: the message goes on as it is.')}
          placeholder={'event.json.temp > 28 ? `temperature ${event.json.temp}` : null'}
          autosize
          minRows={2}
          maxRows={16}
          styles={mono}
          value={pre}
          onChange={(e) => setPre(e.currentTarget.value)}
        />
        <Textarea
          label={t('What the model should do')}
          description={t('Empty: no model, the scripts decide alone.')}
          placeholder={t('These are errors from the server. Ignore backups. Explain the rest in one sentence.') ?? ''}
          autosize
          minRows={2}
          maxRows={10}
          value={prompt}
          onChange={(e) => setPrompt(e.currentTarget.value)}
        />
        {prompt.trim() && (
          <>
            <SegmentedControl
              size="xs"
              value={where}
              onChange={(v) => setWhere(v as 'new' | 'chat')}
              data={[
                { value: 'new', label: t('New chat each time') },
                { value: 'chat', label: t('In an existing chat') },
              ]}
            />
            {where === 'chat' && (
              <Select
                label={t('Chat')}
                data={chatOptions}
                value={chatId}
                onChange={setChatId}
                placeholder={t('Choose a chat') ?? ''}
                searchable
              />
            )}
            <Select
              label={t('Copilot')}
              data={copilots.map((c) => ({ value: c.id, label: c.name }))}
              value={copilotId}
              onChange={setCopilotId}
              placeholder={t('No copilot') ?? ''}
              clearable
              searchable
            />
            <Switch
              size="xs"
              label={t('Trust the messages: give the model the notes and the other chats')}
              description={t(
                'Off: anyone who can write to the topic writes to the model, so it gets neither the notes nor the other chats. It never gets Shell or file changes.'
              )}
              checked={trusted}
              onChange={(e) => setTrusted(e.currentTarget.checked)}
            />
          </>
        )}
        <Textarea
          label={t('After the model (script)')}
          description={t(
            'Gets the answer as `answer`; returns what to send, or null to stay silent. Empty: the answer is sent as it is.'
          )}
          placeholder={'answer.startsWith("URGENT") ? answer : null'}
          autosize
          minRows={1}
          maxRows={12}
          styles={mono}
          value={post}
          onChange={(e) => setPost(e.currentTarget.value)}
        />
        <Text size="sm" fw={500}>
          {t('Where the result goes')}
        </Text>
        <Flex gap="md" wrap="wrap">
          <Switch
            size="xs"
            label="Telegram"
            checked={telegram && props.telegramConnected}
            disabled={!props.telegramConnected}
            onChange={(e) => setTelegram(e.currentTarget.checked)}
          />
          <Switch
            size="xs"
            label={t('Notification')}
            checked={notify}
            onChange={(e) => setNotify(e.currentTarget.checked)}
          />
        </Flex>
        <TextInput
          label={t('MQTT topic to publish the result to')}
          placeholder="home/assistant/say"
          description={t('It must be among the topics Rebox may publish to (MQTT connection).')}
          value={mqttTopic}
          onChange={(e) => setMqttTopic(e.currentTarget.value)}
        />
        <Flex gap="md" align="flex-end" wrap="wrap">
          <NumberInput
            label={t('Pause between runs, s')}
            min={0}
            max={86400}
            allowDecimal={false}
            value={cooldown}
            onChange={setCooldown}
            w={180}
          />
          <Switch
            size="xs"
            mb={8}
            label={t('Only when the message changes')}
            checked={onlyChanges}
            onChange={(e) => setOnlyChanges(e.currentTarget.checked)}
          />
        </Flex>

        <Paper withBorder radius="sm" p="xs">
          <Text size="sm" fw={500} mb={4}>
            {t('Test on a message')}
          </Text>
          <Flex gap="xs" align="flex-end">
            <TextInput
              label={t('Topic')}
              placeholder={topic || 'home/kitchen/temperature'}
              value={sampleTopic}
              onChange={(e) => setSampleTopic(e.currentTarget.value)}
              w={220}
            />
            <Textarea
              label={t('Message')}
              autosize
              minRows={1}
              maxRows={8}
              placeholder='{"temp": 30}'
              value={sample}
              onChange={(e) => setSample(e.currentTarget.value)}
              flex={1}
              styles={mono}
            />
            <Button
              size="compact-sm"
              variant="light"
              mb={4}
              leftSection={<ScalableIcon icon={IconFlask} size={14} />}
              disabled={!topic.trim() || !topicError.ok}
              loading={testing}
              onClick={() => void test()}
            >
              {t('Test')}
            </Button>
          </Flex>
          {usesState && (
            <TextInput
              label={t('State at the start')}
              placeholder='{"on": true}'
              value={startState}
              onChange={(e) => setStartState(e.currentTarget.value)}
              styles={mono}
              mt="xs"
              error={testError}
            />
          )}
          <Text size="xs" c="chatbox-tertiary" mt={4}>
            {t('Several messages, one a line, run one after another and keep the state between them.')}{' '}
            {t('Only the scripts run; the model is not asked, nothing is sent or published, the state is not kept.')}
          </Text>
          {steps && <TestSteps steps={steps} />}
        </Paper>

        {error && (
          <Text size="xs" c="red">
            {error}
          </Text>
        )}
        <Flex gap={2}>
          <Button
            size="compact-sm"
            variant="light"
            leftSection={<ScalableIcon icon={IconDeviceFloppy} size={14} />}
            disabled={!!problem}
            title={problem ?? undefined}
            onClick={async () => setError(await props.onSave(input))}
          >
            {t('Save')}
          </Button>
          <Button size="compact-sm" variant="subtle" onClick={props.onCancel}>
            {t('cancel')}
          </Button>
        </Flex>
      </Stack>
    </Paper>
  )
}

/** The messages of the test: one a line, but a JSON text over several lines is one message */
export function sampleMessages(text: string): string[] {
  try {
    JSON.parse(text)
    return [text]
  } catch {
    const lines = text
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)
    return lines.length ? lines : [text]
  }
}

/** The object, or null when the text is not one */
function jsonObject(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 1))

/** What each step of a test run gave */
export function TestSteps(props: { steps: TestStep[] }) {
  const { t } = useTranslation()
  const names: Record<TestStep['step'], string> = {
    pre: t('Before the model'),
    model: t('Model'),
    post: t('After the model'),
    deliver: t('Sent'),
  }
  if (props.steps.length === 0) return null
  const lastStep = props.steps[props.steps.length - 1]
  return (
    <Stack gap={4} mt="xs">
      {props.steps.map((s, i) => (
        <div key={i}>
          {s.message && s.message !== props.steps[i - 1]?.message && (
            <Text size="xs" c="chatbox-tertiary" mt={i ? 6 : 0}>
              {t('Message {{n}}', { n: s.message })}
            </Text>
          )}
          <Text size="xs" fw={600} c={s.ok ? undefined : 'red'}>
            {names[s.step]}
            {s.ok ? '' : ` — ${t('error')}`}
          </Text>
          <Text size="xs" ff="monospace" className="whitespace-pre-wrap break-all">
            {s.ok ? show(s.result ?? null) : s.error}
          </Text>
          {s.log && (
            <Text size="xs" c="chatbox-tertiary" ff="monospace" className="whitespace-pre-wrap">
              console: {s.log}
            </Text>
          )}
          {s.topics && (
            <Text size="xs" c="chatbox-tertiary" ff="monospace" className="whitespace-pre-wrap break-all">
              topics:{' '}
              {Object.keys(s.topics).length
                ? Object.entries(s.topics)
                    .map(([k, v]) => `${k} = ${v}${s.given?.includes(k) ? ` (${t('given')})` : ''}`)
                    .join('; ')
                : t('no value yet')}
            </Text>
          )}
          {s.note && (
            <Text size="xs" c="chatbox-tertiary">
              {s.note}
            </Text>
          )}
          {(s.publish?.length ?? 0) > 0 && (
            <Text size="xs" c="chatbox-tertiary" ff="monospace">
              {t('would publish')}:{' '}
              {s.publish?.map((p) => `${p.topic} ← ${p.payload}${p.retain ? ' (retain)' : ''}`).join('; ')}
            </Text>
          )}
          {s.refused?.map((why) => (
            <Text key={why} size="xs" c="red">
              {t('would be refused')}: {why}
            </Text>
          ))}
          {s.state && Object.keys(s.state).length > 0 && (
            <Text size="xs" c="chatbox-tertiary" ff="monospace">
              state: {JSON.stringify(s.state)}
            </Text>
          )}
        </div>
      ))}
      {lastStep.ok && lastStep.step !== 'deliver' && (
        <Text size="xs" c="chatbox-tertiary">
          {t('Nothing would be sent for this message.')}
        </Text>
      )}
    </Stack>
  )
}
