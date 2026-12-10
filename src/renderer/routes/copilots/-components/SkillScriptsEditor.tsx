import { ActionIcon, Button, Checkbox, Flex, Select, Stack, Text, Textarea, TextInput } from '@mantine/core'
import {
  buildScriptInput,
  normalizeSkillName,
  SCRIPT_ARG_TYPES,
  SCRIPT_ARGS_MAX,
  SCRIPT_CODE_MAX,
  SCRIPTS_PER_SKILL_MAX,
  type ScriptArg,
  type SkillScript,
} from '@shared/skills'
import { IconTrash } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import platform from '@/platform'

/**
 * The scripts of a skill (see shared/skills.ts): JavaScript the model runs in the app's isolated sandbox. The editor
 * can try one with sample arguments, in that same sandbox.
 */

/** What is wrong with the script at `index`, so that it would not be kept; null when nothing */
export function scriptIssue(scripts: SkillScript[], index: number): 'name' | 'code' | 'duplicate' | null {
  const script = scripts[index]
  const name = normalizeSkillName(script.name)
  if (!name) return 'name'
  if (!script.code.trim()) return 'code'
  const lower = name.toLowerCase()
  if (scripts.findIndex((s) => normalizeSkillName(s.name).toLowerCase() === lower) !== index) return 'duplicate'
  return null
}

function TryScript(props: { script: SkillScript }) {
  const { t } = useTranslation()
  const [sample, setSample] = useState('{}')
  const [output, setOutput] = useState<{ text: string; error: boolean } | null>(null)
  const [running, setRunning] = useState(false)
  if (!platform.runSkillScript) return null

  const run = async () => {
    let given: Record<string, unknown>
    try {
      given = JSON.parse(sample || '{}')
    } catch {
      setOutput({ text: t('The sample arguments are not valid JSON'), error: true })
      return
    }
    // the arguments go through the same check as a call of the model
    const built = buildScriptInput({ ...props.script, args: props.script.args ?? [] }, given)
    if ('error' in built) {
      setOutput({ text: built.error, error: true })
      return
    }
    setRunning(true)
    try {
      const res = await platform.runSkillScript?.(props.script.code, JSON.stringify(built.input))
      setOutput(res?.error ? { text: res.error, error: true } : { text: res?.result ?? '', error: false })
    } finally {
      setRunning(false)
    }
  }

  return (
    <Stack gap={4}>
      <Textarea
        size="xs"
        label={t('Try it: arguments as JSON')}
        value={sample}
        autosize
        minRows={1}
        maxRows={4}
        styles={{ input: { fontFamily: 'monospace' } }}
        onChange={(e) => setSample(e.currentTarget.value)}
      />
      <Flex>
        <Button size="xs" variant="default" loading={running} onClick={() => void run()}>
          {t('Run')}
        </Button>
      </Flex>
      {output && (
        <Text
          size="xs"
          c={output.error ? 'red' : undefined}
          className="whitespace-pre-wrap font-mono rounded-sm bg-chatbox-background-secondary p-xs"
        >
          {output.text}
        </Text>
      )}
    </Stack>
  )
}

export function SkillScriptsEditor(props: {
  value?: SkillScript[]
  onChange: (scripts: SkillScript[] | undefined) => void
}) {
  const { t } = useTranslation()
  const scripts = props.value ?? []
  const set = (next: SkillScript[]) => props.onChange(next.length > 0 ? next : undefined)
  const update = (index: number, patch: Partial<SkillScript>) =>
    set(scripts.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  const updateArg = (index: number, argIndex: number, patch: Partial<ScriptArg>) =>
    update(index, { args: (scripts[index].args ?? []).map((a, k) => (k === argIndex ? { ...a, ...patch } : a)) })

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {t('Scripts')} {scripts.length > 0 ? `(${scripts.length})` : ''}
      </Text>
      <Text size="xs" c="chatbox-tertiary">
        {t(
          'A script is JavaScript the model runs instead of doing the work by hand: it reads its arguments as input and ends with the result. It runs in an isolated sandbox: no files, no network, 5 seconds.'
        )}
      </Text>
      {scripts.map((script, i) => {
        const issue = scriptIssue(scripts, i)
        return (
          <Stack
            // biome-ignore lint/suspicious/noArrayIndexKey: scripts have no id and are edited in place
            key={i}
            gap={6}
            p="xs"
            className="rounded-md border border-solid border-chatbox-border-primary"
          >
            <Flex gap="xs" align="center">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                placeholder={t('Script name') || ''}
                value={script.name}
                maxLength={64}
                onChange={(e) => update(i, { name: e.currentTarget.value })}
              />
              <ActionIcon
                size="sm"
                variant="subtle"
                color="red"
                aria-label={t('Delete') || undefined}
                onClick={() => set(scripts.filter((_, k) => k !== i))}
              >
                <IconTrash size={14} />
              </ActionIcon>
            </Flex>
            {issue && (
              <Text size="xs" c="red">
                {issue === 'duplicate'
                  ? t('Another script has this name: this one will not be saved')
                  : issue === 'name'
                    ? t('A script needs a name: this one will not be saved')
                    : t('A script needs code: this one will not be saved')}
              </Text>
            )}
            <TextInput
              size="xs"
              placeholder={t('What it does and when to run it') || ''}
              value={script.description}
              maxLength={400}
              onChange={(e) => update(i, { description: e.currentTarget.value })}
            />
            <Stack gap={4}>
              {(script.args ?? []).map((arg, k) => (
                <Flex
                  // biome-ignore lint/suspicious/noArrayIndexKey: arguments have no id and are edited in place
                  key={k}
                  gap={4}
                  align="center"
                  wrap="wrap"
                >
                  <TextInput
                    size="xs"
                    w={110}
                    placeholder={t('argument') || ''}
                    value={arg.name}
                    maxLength={40}
                    onChange={(e) => updateArg(i, k, { name: e.currentTarget.value })}
                  />
                  <Select
                    size="xs"
                    w={95}
                    allowDeselect={false}
                    data={SCRIPT_ARG_TYPES.map((x) => ({ value: x, label: x }))}
                    value={arg.type}
                    onChange={(v) => updateArg(i, k, { type: (v ?? 'string') as ScriptArg['type'] })}
                  />
                  <Checkbox
                    size="xs"
                    label={t('required')}
                    checked={!!arg.required}
                    onChange={(e) => updateArg(i, k, { required: e.currentTarget.checked })}
                  />
                  <TextInput
                    size="xs"
                    style={{ flex: 1, minWidth: 120 }}
                    placeholder={t('what it is') || ''}
                    value={arg.description}
                    maxLength={200}
                    onChange={(e) => updateArg(i, k, { description: e.currentTarget.value })}
                  />
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="red"
                    aria-label={t('Delete') || undefined}
                    onClick={() => update(i, { args: (script.args ?? []).filter((_, n) => n !== k) })}
                  >
                    <IconTrash size={12} />
                  </ActionIcon>
                </Flex>
              ))}
              <Flex>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  disabled={(script.args ?? []).length >= SCRIPT_ARGS_MAX}
                  onClick={() =>
                    update(i, { args: [...(script.args ?? []), { name: '', description: '', type: 'string' }] })
                  }
                >
                  {t('Add an argument')}
                </Button>
              </Flex>
            </Stack>
            <Textarea
              size="xs"
              placeholder={'const total = input.items.reduce((a, b) => a + b, 0)\nreturn { total }'}
              value={script.code}
              maxLength={SCRIPT_CODE_MAX}
              autosize
              minRows={4}
              maxRows={14}
              styles={{ input: { fontFamily: 'monospace' } }}
              onChange={(e) => update(i, { code: e.currentTarget.value })}
            />
            <TryScript script={script} />
          </Stack>
        )
      })}
      <Flex>
        <Button
          size="xs"
          variant="default"
          disabled={scripts.length >= SCRIPTS_PER_SKILL_MAX}
          onClick={() => set([...scripts, { name: '', description: '', code: '' }])}
        >
          {t('Add a script')}
        </Button>
      </Flex>
    </Stack>
  )
}
