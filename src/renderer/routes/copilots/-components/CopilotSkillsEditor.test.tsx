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
const runSkillScript = vi.fn()
const runSystemScript = vi.fn()
const isSkillScriptAllowed = vi.fn(async (_runtime: string, _code: string) => false)
const forgetSkillScript = vi.fn(async (_runtime: string, _code: string) => true)
const getBlob = vi.fn()
vi.mock('@/platform', () => ({
  default: {
    type: 'desktop',
    parseFileLocally: (f: File) => parseFileLocally(f),
    runSkillScript: (c: string, i: string) => runSkillScript(c, i),
    runSystemScript: (r: unknown) => runSystemScript(r),
    isSkillScriptAllowed: (r: string, c: string) => isSkillScriptAllowed(r, c),
    forgetSkillScript: (r: string, c: string) => forgetSkillScript(r, c),
  },
}))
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

// Mantine's autosizing textarea and select watch their size
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never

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
  vi.clearAllMocks()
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

  it('adds a script to a skill, marks it as not kept until it has a name and code, and tries it in the sandbox', async () => {
    runSkillScript.mockResolvedValueOnce({ result: 'Result:\n6' })
    render(<Harness start={[{ name: 'Math', description: '', content: 'text' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Math' }))
    fireEvent.click(screen.getByText('Add a script'))
    expect(screen.getByText('A script needs a name: this one will not be saved')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Script name'), { target: { value: 'total' } })
    expect(screen.getByText('A script needs code: this one will not be saved')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText(/const total = input\.items/), {
      target: { value: 'input.items.reduce((a, b) => a + b, 0)' },
    })
    expect(screen.queryByText(/this one will not be saved/)).toBeNull()
    fireEvent.click(screen.getByText('Add an argument'))
    fireEvent.change(screen.getByPlaceholderText('argument'), { target: { value: 'items' } })
    fireEvent.change(screen.getByLabelText('Try it: arguments as JSON'), { target: { value: '{"items":"[1,2,3]"}' } })
    fireEvent.click(screen.getByText('Run'))
    await waitFor(() => expect(screen.getByText(/Result:/)).toBeTruthy())
    // the arguments went through the same check as a call of the model: a json argument given as text is parsed
    expect(runSkillScript).toHaveBeenCalledWith('input.items.reduce((a, b) => a + b, 0)', '{"items":"[1,2,3]"}')
  })

  it('says when the sample arguments are not JSON, and when a required one is missing', async () => {
    render(
      <Harness
        start={[
          {
            name: 'Math',
            description: '',
            content: 'text',
            scripts: [
              {
                name: 'total',
                description: '',
                code: '1',
                args: [{ name: 'n', description: '', type: 'number', required: true }],
              },
            ],
          },
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Math' }))
    fireEvent.change(screen.getByLabelText('Try it: arguments as JSON'), { target: { value: '{oops' } })
    fireEvent.click(screen.getByText('Run'))
    expect(await screen.findByText('The sample arguments are not valid JSON')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Try it: arguments as JSON'), { target: { value: '{}' } })
    fireEvent.click(screen.getByText('Run'))
    expect(await screen.findByText(/Missing argument "n"/)).toBeTruthy()
  })

  it('marks a system script with a warning, and tries it through the same path as the model: the app asks first', async () => {
    runSystemScript.mockResolvedValueOnce({ result: 'Exit code: 0\n\n3 rows' })
    const start = [
      {
        name: 'Files',
        description: '',
        content: 'text',
        scripts: [
          {
            name: 'count',
            description: '',
            runtime: 'python' as const,
            code: 'print(3)',
            args: [{ name: 'path', description: '', type: 'string' as const, required: true }],
          },
        ],
      },
    ]
    render(<Harness start={start} />)
    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    expect(screen.getByText(/runs on your computer with your rights/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Try it: arguments as JSON'), { target: { value: '{"path":"a b.csv"}' } })
    fireEvent.click(screen.getByText('Run'))
    await waitFor(() => expect(screen.getByText(/3 rows/)).toBeTruthy())
    expect(runSystemScript).toHaveBeenCalledWith({
      skill: 'Files',
      script: 'count',
      runtime: 'python',
      code: 'print(3)',
      argv: ['a b.csv'],
      stdin: '{"path":"a b.csv"}',
      workdir: 'temp',
    })
    expect(runSkillScript).not.toHaveBeenCalled()
  })

  it('says when a system script is allowed to run without asking, and takes that back on a click', async () => {
    isSkillScriptAllowed.mockResolvedValue(true)
    const start = [
      {
        name: 'Files',
        description: '',
        content: 'text',
        scripts: [{ name: 'c', description: '', runtime: 'node' as const, code: 'x' }],
      },
    ]
    render(<Harness start={start} />)
    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    expect(await screen.findByText('Allowed to run without asking (this exact text).')).toBeTruthy()
    isSkillScriptAllowed.mockResolvedValue(false)
    fireEvent.click(screen.getByText('Ask again'))
    await waitFor(() => expect(forgetSkillScript).toHaveBeenCalledWith('node', 'x'))
    await waitFor(() => expect(screen.queryByText('Allowed to run without asking (this exact text).')).toBeNull())
    isSkillScriptAllowed.mockResolvedValue(false)
  })

  it('deletes a skill', () => {
    render(<Harness start={[sk('A'), sk('B')]} />)
    fireEvent.click(screen.getAllByLabelText('Delete')[0])
    expect(screen.getByTestId('names').textContent).toBe('B')
  })
})
