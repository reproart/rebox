import { Button, Checkbox, Flex, Text, TextInput, Title, UnstyledButton } from '@mantine/core'
import { addTask, type ProjectTask, toggleProjectTask } from '@shared/projects'
import { IconPin, IconPlus } from '@tabler/icons-react'
import { useNavigate } from '@tanstack/react-router'
import { type FC, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type StoredProject, useProjects } from '@/hooks/useProjects'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'

/**
 * A tag as a project: its goal and its list, read from the fragment that makes it one, beside all that has the tag
 * (`children`). Without such a fragment it is only a tag, which can be made a project here.
 */
export const ProjectView: FC<{ tag: string; project?: StoredProject; children: ReactNode }> = ({
  tag,
  project,
  children,
}) => {
  const { t } = useTranslation()
  const { pin, unpin } = useProjects()
  const navigate = useNavigate()
  const setNotesSource = useUIStore((s) => s.setNotesSource)
  if (!project) {
    return (
      <>
        <Flex align="center" gap="sm" wrap="wrap">
          <Title order={3}>#{tag}</Title>
          <Button
            size="compact-sm"
            variant="light"
            leftSection={<IconPin size={14} />}
            onClick={() => void pin(tag)}
            title={t('With a goal, instructions for the model and a to-do list. They are one fragment.') ?? undefined}
          >
            {t('Pin as a project')}
          </Button>
        </Flex>
        {children}
      </>
    )
  }

  const edit = () => {
    setNotesSource(project.from.kind === 'file' ? 'folder' : 'rebox')
    void navigate({ to: '/notes', search: { open: project.from.id } })
  }
  return (
    <>
      <header>
        <Flex align="baseline" gap="md" wrap="wrap">
          <Title order={3} className="break-words min-w-0">
            {project.name}
          </Title>
          <Text size="xs" c="chatbox-tertiary">
            #{tag}
          </Text>
          <Quiet label={t('Edit')} onClick={edit} />
          <Quiet
            label={t('Unpin')}
            onClick={async () => {
              if (await unpin(project)) toastActions.add(t('It is a tag again. The fragment stays.'), 3000)
            }}
          />
        </Flex>
        <Text size="sm" c={project.goal ? 'chatbox-secondary' : 'chatbox-tertiary'} mt={4}>
          {project.goal || t('No goal yet: press Edit and write it under the name.')}
        </Text>
      </header>
      <Flex gap="xl" wrap="wrap">
        <div className="flex-[1_1_280px] min-w-0">
          <Tasks project={project} />
        </div>
        <div className="flex-[1_1_320px] min-w-0">{children}</div>
      </Flex>
    </>
  )
}

const Quiet: FC<{ label: string | null; onClick: () => void }> = ({ label, onClick }) => (
  <UnstyledButton onClick={onClick}>
    <Text size="xs" c="chatbox-tertiary" className="hover:underline">
      {label}
    </Text>
  </UnstyledButton>
)

const Tasks: FC<{ project: StoredProject }> = ({ project }) => {
  const { t } = useTranslation()
  const { change } = useProjects()
  const [draft, setDraft] = useState('')
  const [showDone, setShowDone] = useState(false)
  const done = project.tasks.filter((x) => x.done)
  const save = async (edit: (text: string) => string | null) => {
    const saved = await change(project, edit).catch(() => false)
    if (!saved) toastActions.add(t('The text of the project has changed meanwhile; look at it and try again.'), 4000)
    return saved
  }
  const box = (task: ProjectTask) => (
    <Checkbox
      key={`${task.line}-${task.text}`}
      size="xs"
      py={6}
      pl={task.nested ? 'lg' : undefined}
      checked={task.done}
      onChange={() => void save((text) => toggleProjectTask(text, task))}
      label={
        <Text span size="sm" c={task.done ? 'chatbox-tertiary' : undefined} td={task.done ? 'line-through' : undefined}>
          {task.text}
        </Text>
      }
    />
  )
  return (
    <section aria-label={t('To do') ?? 'To do'} data-testid="project-tasks">
      <Text size="xs" fw={500} c="chatbox-tertiary" mb={4}>
        {t('To do')}
      </Text>
      {project.tasks.filter((x) => !x.done).map(box)}
      <TextInput
        size="sm"
        variant="unstyled"
        leftSection={<IconPlus size={14} />}
        leftSectionWidth={24}
        placeholder={t('New task…') ?? ''}
        aria-label={t('New task…') ?? 'New task…'}
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onKeyDown={async (e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || !draft.trim()) return
          e.preventDefault()
          if (await save((text) => addTask(text, draft))) setDraft('')
        }}
      />
      {done.length > 0 && (
        <>
          <Quiet
            label={t('Done: {{done}} of {{total}}', { done: done.length, total: project.tasks.length })}
            onClick={() => setShowDone(!showDone)}
          />
          {showDone && done.map(box)}
        </>
      )}
    </section>
  )
}
