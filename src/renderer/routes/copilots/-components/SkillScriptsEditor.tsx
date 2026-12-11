import { ActionIcon, Button, Checkbox, Flex, Select, Stack, Text, Textarea, TextInput } from '@mantine/core'
import {
  buildScriptInput,
  isSystemScript,
  normalizeSkillName,
  SCRIPT_ARG_TYPES,
  SCRIPT_ARGS_MAX,
  SCRIPT_CODE_MAX,
  SCRIPTS_PER_SKILL_MAX,
  type ScriptArg,
  type ScriptRuntime,
  type SkillScript,
  scriptCommandInput,
} from '@shared/skills'
import { IconTrash } from '@tabler/icons-react'
import { useCallback, useEffect, useState } from 'react'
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

function TryScript(props: { script: SkillScript; skillName: string }) {
  const { t } = useTranslation()
  const [sample, setSample] = useState('{}')
  const [output, setOutput] = useState<{ text: string; error: boolean } | null>(null)
  const [running, setRunning] = useState(false)
  const system = isSystemScript(props.script)
  if (system ? !platform.runSystemScript : !platform.runSkillScript) return null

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
      let res: { result?: string; error?: string } | undefined
      if (props.script.runtime) {
        // the same path as a call of the model: the app asks before anything starts
        const { argv, stdin } = scriptCommandInput(props.script, built.input)
        res = await platform.runSystemScript?.({
          skill: props.skillName,
          script: props.script.name,
          runtime: props.script.runtime,
          code: props.script.code,
          argv,
          stdin,
          workdir: props.script.workdir ?? 'temp',
        })
      } else {
        res = await platform.runSkillScript?.(props.script.code, JSON.stringify(built.input))
      }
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

/** Whether the user allowed this exact system script to run without asking, with a way to take that back */
function SystemScriptStatus(props: { script: SkillScript }) {
  const { t } = useTranslation()
  const { runtime, code } = props.script
  const [allowed, setAllowed] = useState(false)
  const refresh = useCallback(async () => {
    setAllowed(runtime && code.trim() ? ((await platform.isSkillScriptAllowed?.(runtime, code)) ?? false) : false)
  }, [runtime, code])
  useEffect(() => {
    void refresh()
  }, [refresh])
  if (!allowed) return null
  return (
    <Flex gap="xs" align="center">
      <Text size="xs" c="orange">
        {t('Allowed to run without asking (this exact text).')}
      </Text>
      <Button
        size="compact-xs"
        variant="subtle"
        onClick={() => runtime && void platform.forgetSkillScript?.(runtime, code).then(refresh)}
      >
        {t('Ask again')}
      </Button>
    </Flex>
  )
}

const RUNTIME_LABELS: Record<ScriptRuntime | 'sandbox', string> = {
  sandbox: 'Isolated sandbox (JavaScript, no files, no network)',
  node: 'Node.js on this computer',
  python: 'Python on this computer',
  shell: 'Shell on this computer (macOS and Linux)',
  powershell: 'PowerShell on this computer (Windows)',
}

export function SkillScriptsEditor(props: {
  value?: SkillScript[]
  skillName?: string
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
            <Select
              size="xs"
              label={t('Runs in')}
              allowDeselect={false}
              data={(Object.keys(RUNTIME_LABELS) as (ScriptRuntime | 'sandbox')[]).map((key) => ({
                value: key,
                label: t(RUNTIME_LABELS[key]),
              }))}
              value={script.runtime ?? 'sandbox'}
              onChange={(v) =>
                update(i, {
                  runtime: !v || v === 'sandbox' ? undefined : (v as ScriptRuntime),
                  ...(!v || v === 'sandbox' ? { workdir: undefined } : {}),
                })
              }
            />
            {script.runtime && (
              <Stack gap={4}>
                <Text size="xs" c="red">
                  {t(
                    'This script runs on your computer with your rights: it can read and change any file you can and use the network. Whoever uses this copilot is shown the whole script and asked before it runs. The arguments reach it in the order below and as JSON on stdin.'
                  )}
                </Text>
                <Select
                  size="xs"
                  label={t('Starts in')}
                  allowDeselect={false}
                  data={[
                    { value: 'temp', label: t('A new empty folder (deleted afterwards)') },
                    { value: 'folder', label: t('The first folder shared with the Files tools (changes are listed)') },
                  ]}
                  value={script.workdir ?? 'temp'}
                  onChange={(v) => update(i, { workdir: v === 'folder' ? 'folder' : undefined })}
                />
                <SystemScriptStatus script={script} />
              </Stack>
            )}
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
              placeholder={
                script.runtime === 'python'
                  ? 'import json, sys\nargs = json.load(sys.stdin)\nprint(sum(args["items"]))'
                  : script.runtime === 'node'
                    ? 'const args = JSON.parse(require("fs").readFileSync(0, "utf8"))\nconsole.log(args.items.length)'
                    : script.runtime === 'shell'
                      ? 'echo "first argument: $1"'
                      : script.runtime === 'powershell'
                        ? 'Write-Output "first argument: $($args[0])"'
                        : 'const total = input.items.reduce((a, b) => a + b, 0)\nreturn { total }'
              }
              value={script.code}
              maxLength={SCRIPT_CODE_MAX}
              autosize
              minRows={4}
              maxRows={14}
              styles={{ input: { fontFamily: 'monospace' } }}
              onChange={(e) => update(i, { code: e.currentTarget.value })}
            />
            <TryScript script={script} skillName={props.skillName || 'skill'} />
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
