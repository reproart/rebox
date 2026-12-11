import { ActionIcon, Button, Collapse, FileButton, Flex, Stack, Text, Textarea, TextInput } from '@mantine/core'
import {
  cleanSkills,
  normalizeSkillName,
  parseSkillMarkdown,
  SKILL_CONTENT_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_MAX,
  SKILLS_MAX,
  type Skill,
  skillsListText,
} from '@shared/skills'
import { IconChevronDown, IconChevronRight, IconTrash } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { estimateTokens } from '@/packages/token'
import platform from '@/platform'
import storage from '@/storage'
import * as toastActions from '@/stores/toastActions'
import { SkillScriptsEditor } from './SkillScriptsEditor'

/**
 * The skills of a copilot: named instructions the model loads only when a task needs them (see shared/skills.ts).
 * The editor shows what they cost: the list is in every request, the texts only when loaded.
 */

const PLAIN_TEXT = /\.(md|markdown|txt|csv|json|ya?ml)$/i

/** The text of a reference file: read as it is, or, for documents (PDF, Word…), by the app's own parser */
async function readFileText(file: File): Promise<string> {
  if (PLAIN_TEXT.test(file.name) || file.type.startsWith('text/')) return await file.text()
  if (platform.type !== 'desktop') throw new Error('Documents can be read in the desktop app only')
  const parsed = await platform.parseFileLocally(file)
  if (!parsed.isSupported || !parsed.key) throw new Error(parsed.errorCode || 'unsupported')
  return (await storage.getBlob(parsed.key).catch(() => '')) || ''
}

/** What is wrong with the skill at `index`, so that it would not be kept; null when nothing */
export function skillIssue(skills: Skill[], index: number): 'name' | 'content' | 'duplicate' | null {
  const skill = skills[index]
  const name = normalizeSkillName(skill.name)
  if (!name) return 'name'
  if (!skill.content.trim()) return 'content'
  const lower = name.toLowerCase()
  if (skills.findIndex((s) => normalizeSkillName(s.name).toLowerCase() === lower) !== index) return 'duplicate'
  return null
}

export function CopilotSkillsEditor(props: { value?: Skill[]; onChange: (skills: Skill[] | undefined) => void }) {
  const { t } = useTranslation()
  const skills = props.value ?? []
  const [open, setOpen] = useState(() => skills.length > 0)
  const [expanded, setExpanded] = useState<number | null>(null)

  const set = (next: Skill[]) => props.onChange(next.length > 0 ? next : undefined)
  const update = (index: number, patch: Partial<Skill>) =>
    set(skills.map((s, i) => (i === index ? { ...s, ...patch } : s)))

  const kept = cleanSkills(skills)
  const listTokens = estimateTokens(skillsListText(kept))
  const textTokens = kept.reduce(
    (n, s) => n + estimateTokens(s.content) + (s.scripts ?? []).reduce((m, sc) => m + estimateTokens(sc.code), 0),
    0
  )

  const importFiles = async (files: File[]) => {
    const added: Skill[] = []
    const cut: string[] = []
    let skipped = 0
    for (const file of files) {
      let text = ''
      try {
        text = await readFileText(file)
      } catch {
        // not a file the app can read: counted as skipped
      }
      const skill = parseSkillMarkdown(text, file.name)
      if (skill) {
        added.push(skill)
        if (text.trim().length > SKILL_CONTENT_MAX) cut.push(skill.name)
      } else skipped++
    }
    // a skill with the same name replaces the one already there
    const names = new Set(added.map((s) => s.name.toLowerCase()))
    const next = [...skills.filter((s) => !names.has(normalizeSkillName(s.name).toLowerCase())), ...added]
    set(next)
    if (cut.length > 0) {
      toastActions.add(
        t(
          'Cut to {{max}} characters: {{names}}. Split a long text into several skills, or put it in a knowledge base.',
          {
            max: SKILL_CONTENT_MAX,
            names: cut.join(', '),
          }
        )
      )
    }
    toastActions.add(
      skipped > 0
        ? t('Imported {{count}} skills, {{skipped}} files had no name or text', { count: added.length, skipped })
        : t('Imported {{count}} skills', { count: added.length })
    )
  }

  return (
    <Stack gap="xs">
      <Button
        variant="subtle"
        size="xs"
        px={0}
        justify="flex-start"
        onClick={() => setOpen((v) => !v)}
        leftSection={<ScalableIcon icon={open ? IconChevronDown : IconChevronRight} size={14} />}
      >
        {t('Skills of this copilot')}
        {skills.length > 0 ? ` (${skills.length})` : ''}
      </Button>
      <Collapse in={open}>
        <Stack gap="sm" pl="sm" className="border-0 border-l border-solid border-chatbox-border-primary">
          <Text size="xs" c="chatbox-tertiary">
            {t(
              'A skill is a piece of instructions (a style guide, a checklist, a glossary) that the model loads only when the task needs it. Every request holds just the list of names and descriptions, so a copilot can carry a lot of know-how at a small cost. A skill is text only: it runs nothing.'
            )}
          </Text>

          {skills.map((skill, i) => {
            const issue = skillIssue(skills, i)
            const isOpen = expanded === i
            return (
              <Stack
                // biome-ignore lint/suspicious/noArrayIndexKey: skills have no id and are edited in place
                key={i}
                gap={4}
                p="xs"
                className="rounded-md border border-solid border-chatbox-border-primary"
              >
                <Flex align="center" gap="xs">
                  <Button
                    variant="subtle"
                    size="compact-xs"
                    px={4}
                    onClick={() => setExpanded(isOpen ? null : i)}
                    leftSection={<ScalableIcon icon={isOpen ? IconChevronDown : IconChevronRight} size={12} />}
                    style={{ flex: 1, justifyContent: 'flex-start' }}
                  >
                    {normalizeSkillName(skill.name) || t('New skill')}
                  </Button>
                  <Text size="xs" c="chatbox-tertiary">
                    ~{estimateTokens(skill.content)} {t('tokens')}
                  </Text>
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="red"
                    aria-label={t('Delete') || undefined}
                    onClick={() => {
                      set(skills.filter((_, k) => k !== i))
                      setExpanded(null)
                    }}
                  >
                    <ScalableIcon icon={IconTrash} size={14} />
                  </ActionIcon>
                </Flex>
                {issue && (
                  <Text size="xs" c="red">
                    {issue === 'duplicate'
                      ? t('Another skill has this name: this one will not be saved')
                      : issue === 'name'
                        ? t('A skill needs a name: this one will not be saved')
                        : t('A skill needs instructions: this one will not be saved')}
                  </Text>
                )}
                <Collapse in={isOpen}>
                  <Stack gap="xs" mt={4}>
                    <TextInput
                      size="xs"
                      label={t('Name')}
                      value={skill.name}
                      maxLength={SKILL_NAME_MAX}
                      onChange={(e) => update(i, { name: e.currentTarget.value })}
                    />
                    <Textarea
                      size="xs"
                      label={t('What it is for')}
                      description={t('The model decides by this line whether to load the skill')}
                      value={skill.description}
                      maxLength={SKILL_DESCRIPTION_MAX}
                      autosize
                      minRows={1}
                      maxRows={4}
                      onChange={(e) => update(i, { description: e.currentTarget.value })}
                    />
                    <Textarea
                      size="xs"
                      label={t('Instructions')}
                      value={skill.content}
                      maxLength={SKILL_CONTENT_MAX}
                      autosize
                      minRows={4}
                      maxRows={14}
                      onChange={(e) => update(i, { content: e.currentTarget.value })}
                    />
                    <SkillScriptsEditor
                      value={skill.scripts}
                      skillName={normalizeSkillName(skill.name)}
                      onChange={(scripts) => update(i, { scripts })}
                    />
                  </Stack>
                </Collapse>
              </Stack>
            )
          })}

          <Flex gap="xs" wrap="wrap">
            <Button
              variant="default"
              size="xs"
              disabled={skills.length >= SKILLS_MAX}
              onClick={() => {
                set([...skills, { name: '', description: '', content: '' }])
                setExpanded(skills.length)
              }}
            >
              {t('Add a skill')}
            </Button>
            <FileButton
              onChange={(files) => void importFiles(files)}
              accept=".md,.markdown,.txt,.csv,.json,.pdf,.docx,.pptx,.xlsx,.epub,text/markdown,text/plain"
              multiple
            >
              {(p) => (
                <Button {...p} variant="default" size="xs">
                  {t('Import from Markdown files')}
                </Button>
              )}
            </FileButton>
          </Flex>
          {kept.length > 0 && (
            <Text size="xs" c="chatbox-tertiary">
              {t('In every request: the list, ~{{list}} tokens. Only when loaded: the texts, ~{{text}} tokens.', {
                list: listTokens,
                text: textTokens,
              })}
            </Text>
          )}
        </Stack>
      </Collapse>
    </Stack>
  )
}
