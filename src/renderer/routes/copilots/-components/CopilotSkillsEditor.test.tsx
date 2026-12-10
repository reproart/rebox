// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { Skill } from '@shared/skills'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? Object.entries(vars).reduce((s, [k, v]) => s.replace(`{{${k}}}`, String(v)), key) : key,
  }),
}))
const parseFileLocally = vi.fn()
const getBlob = vi.fn()
vi.mock('@/platform', () => ({ default: { type: 'desktop', parseFileLocally: (f: File) => parseFileLocally(f) } }))
vi.mock('@/storage', () => ({ default: { getBlob: (k: string) => getBlob(k) } }))
const toasts: string[] = []
vi.mock('@/stores/toastActions', () => ({ add: (text: string) => toasts.push(text) }))

// jsdom has neither this nor File.text()
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
  onchange: null,
})) as never

File.prototype.text ??= function (this: File) {
  return new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(this)
  })
}

const { CopilotSkillsEditor, skillIssue } = await import('./CopilotSkillsEditor')

afterEach(() => {
  cleanup()
  toasts.length = 0
})

const sk = (name: string, content = 'text', description = ''): Skill => ({ name, description, content })

describe('what is wrong with a skill', () => {
  it('is a missing name or instructions, or a name another skill already has', () => {
    const list = [sk('Style'), sk(''), sk('Empty', '  '), sk('style ')]
    expect(skillIssue(list, 0)).toBeNull()
    expect(skillIssue(list, 1)).toBe('name')
    expect(skillIssue(list, 2)).toBe('content')
    expect(skillIssue(list, 3)).toBe('duplicate')
  })
})

function Harness(props: { start?: Skill[] }) {
  const [skills, setSkills] = useState<Skill[] | undefined>(props.start)
  return (
    <MantineProvider>
      <CopilotSkillsEditor value={skills} onChange={setSkills} />
      <output data-testid="names">{(skills ?? []).map((s) => s.name).join('|')}</output>
    </MantineProvider>
  )
}

describe('the skills editor', () => {
  it('lists the skills of a copilot, with what the list costs in every request', () => {
    render(
      <Harness start={[sk('Report style', 'Headings first.', 'how to format a report'), sk('Glossary', 'MRR: x')]} />
    )
    expect(screen.getByText('Report style')).toBeTruthy()
    expect(screen.getByText('Glossary')).toBeTruthy()
    expect(screen.getByText(/In every request: the list, ~\d+ tokens\. Only when loaded/)).toBeTruthy()
  })

  it('adds a skill, which is marked as not kept until it has a name and instructions', () => {
    render(<Harness />)
    fireEvent.click(screen.getByText('Skills of this copilot'))
    fireEvent.click(screen.getByText('Add a skill'))
    expect(screen.getByText('A skill needs a name: this one will not be saved')).toBeTruthy()
  })

  it('imports skills from Markdown files, one with a header and one without, and replaces a skill of the same name', async () => {
    const { container } = render(<Harness start={[sk('Glossary', 'old text')]} />)
    const input = container.querySelector('input[type=file]') as HTMLInputElement
    const files = [
      new File(['---\nname: Glossary\ndescription: terms\n---\nnew text'], 'SKILL.md', { type: 'text/markdown' }),
      new File(['# Checklist\n\nCheck the numbers.'], 'check.md', { type: 'text/markdown' }),
      new File(['   '], 'empty.md', { type: 'text/markdown' }),
    ]
    fireEvent.change(input, { target: { files } })
    await waitFor(() => expect(screen.getByTestId('names').textContent).toBe('Glossary|Checklist'))
    expect(toasts).toEqual(['Imported 2 skills, 1 files had no name or text'])
  })

  it("reads a document (PDF, Word…) with the app's parser, and says when a long one was cut", async () => {
    parseFileLocally.mockResolvedValueOnce({ isSupported: true, key: 'k1' })
    getBlob.mockResolvedValueOnce(`Contract terms\n\n${'clause '.repeat(4000)}`)
    parseFileLocally.mockResolvedValueOnce({ isSupported: false, errorCode: 'unsupported' })
    const { container } = render(<Harness />)
    const input = container.querySelector('input[type=file]') as HTMLInputElement
    const files = [
      new File(['%PDF'], 'contract-terms.pdf', { type: 'application/pdf' }),
      new File(['x'], 'photo.heic', { type: 'image/heic' }),
    ]
    fireEvent.change(input, { target: { files } })
    await waitFor(() => expect(screen.getByTestId('names').textContent).toBe('contract terms'))
    expect(toasts[0]).toBe(
      'Cut to 20000 characters: contract terms. Split a long text into several skills, or put it in a knowledge base.'
    )
    expect(toasts[1]).toBe('Imported 1 skills, 1 files had no name or text')
    expect(parseFileLocally).toHaveBeenCalledTimes(2)
  })

  it('deletes a skill', () => {
    render(<Harness start={[sk('A'), sk('B')]} />)
    fireEvent.click(screen.getAllByLabelText('Delete')[0])
    expect(screen.getByTestId('names').textContent).toBe('B')
  })
})
