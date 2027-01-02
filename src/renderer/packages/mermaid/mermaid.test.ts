import { describe, expect, it, vi } from 'vitest'
import { drawDiagram } from './draw'
import { mended, readableColours } from './repair'
import { diagramConfig, planConfig } from './theme'

describe('colours of the model', () => {
  it('get words that can be read on them', () => {
    const source =
      'graph LR\n  A-->B\n  style A fill:#e1f5fe,stroke:#01579b\n  classDef bad fill:#8b0000;\n  class B bad'
    expect(readableColours(source).split('\n').slice(2, 4)).toEqual([
      '  style A fill:#e1f5fe,stroke:#01579b,color:#1f1f24',
      '  classDef bad fill:#8b0000,color:#ffffff;',
    ])
  })
  it('stay when they can be read already, or say nothing of a ground', () => {
    for (const line of [
      'style A fill:#e1f5fe,color:#000',
      'style A stroke:#333,stroke-width:2px',
      'style A fill:none',
      'classDef x fill:#123,color:white',
    ]) {
      expect(readableColours(line)).toBe(line)
    }
    expect(readableColours('style A fill:#fff,color:#eee,stroke:#333')).toBe(
      'style A fill:#fff,stroke:#333,color:#1f1f24'
    )
    expect(readableColours('style A color:#fff,fill:rgb(255, 255, 224)')).toBe(
      'style A fill:rgb(255, 255, 224),color:#1f1f24'
    )
  })
})

describe('mending', () => {
  it('puts words with brackets into quotes, whatever the shape', () => {
    const source = [
      'flowchart TD',
      '  A[Вызов foo(bar)] --> B{Есть (ли) кэш?}',
      '  B -->|да (быстро)| C(Ответ [1])',
      '  C --> D["уже (в кавычках)"]',
      '  D --> E[(База)]',
      '  style A fill:#fff',
    ].join('\n')
    expect(mended(source)?.split('\n')).toEqual([
      'flowchart TD',
      '  A["Вызов foo(bar)"] --> B{"Есть (ли) кэш?"}',
      '  B -->|"да (быстро)"| C("Ответ [1]")',
      '  C --> D["уже (в кавычках)"]',
      '  D --> E[(База)]',
      '  style A fill:#fff',
    ])
    expect(mended('graph TD\n  A[Он сказал "да" (вслух)]')).toContain('A["Он сказал #quot;да#quot; (вслух)"]')
  })
  it('puts the names of a chart into quotes', () => {
    const source =
      'xychart-beta\n  title Продажи\n  x-axis [янв, "фев", 3]\n  y-axis тыс. руб. 0 --> 100\n  bar [1, 2, 3]'
    expect(mended(source)).toBe(
      'xychart-beta\n  title "Продажи"\n  x-axis ["янв", "фев", 3]\n  y-axis "тыс. руб." 0 --> 100\n  bar [1, 2, 3]'
    )
    expect(mended('xychart-beta\n  x-axis Месяц [янв]')).toContain('x-axis "Месяц" ["янв"]')
  })
  it('puts the names of a quadrant chart into quotes', () => {
    const source = 'quadrantChart\n  title Задачи\n  x-axis Легко --> Трудно\n  quadrant-1 Делать\n  Теги: [0.2, 0.8]'
    expect(mended(source)).toBe(
      'quadrantChart\n  title Задачи\n  x-axis "Легко" --> "Трудно"\n  quadrant-1 "Делать"\n  "Теги": [0.2, 0.8]'
    )
  })
  it.each([
    ['pie\n  title Доли\n  Модели : 3', 'pie\n  title Доли\n  "Модели" : 3'],
    ['sequenceDiagram\n  А->>Б: запрос; ответ', 'sequenceDiagram\n  А->>Б: запрос#59; ответ'],
    ['gitGraph\n  branch разработка\n  checkout main', 'gitGraph\n  branch "разработка"\n  checkout main'],
    ['architecture-beta\n  group a(cloud)[Облако]', 'architecture-beta\n  group a(cloud)["Облако"]'],
    ['mindmap\n  root((Проект (v2)))\n    Код (TS)', 'mindmap\n  root(("Проект (v2)"))\n    Код (TS)'],
    ['---\ntitle: graph\n---\n%% graph\npie\n  А : 1', '---\ntitle: graph\n---\n%% graph\npie\n  "А" : 1'],
  ])('knows what other kinds refuse: %s', (source, right) => {
    expect(mended(source)).toBe(right)
  })
  it('has nothing to do with other kinds, or with what is right', () => {
    expect(mended('sequenceDiagram\n  A->>B: x (y)')).toBeUndefined()
    expect(mended('graph TD\n  A["x"] --> B["y"]')).toBeUndefined()
  })
})

describe('drawing', () => {
  const fake = (render: (text: string) => string) => ({
    initialize: vi.fn(),
    render: vi.fn(async (_id: string, text: string) => ({ svg: render(text) }) as never),
  })
  it('tries the mended text once, and only when the first is refused', async () => {
    const picky = fake((text) => {
      if (!text.includes('"')) throw new Error('Parse error')
      return 'drawn'
    })
    expect(await drawDiagram(picky, 'graph TD\n  A[x (y)]', 'dark')).toBe('drawn')
    expect(picky.render).toHaveBeenCalledTimes(2)
    await expect(drawDiagram(picky, 'pie\n  x', 'dark')).rejects.toThrow('Parse error')
    expect(picky.render).toHaveBeenCalledTimes(3)
  })
  it('draws one at a time, as the configuration is shared, also after a failure', async () => {
    const order: string[] = []
    const slow = {
      initialize: vi.fn((c: { themeVariables?: { background?: string } }) => {
        order.push(`set ${c.themeVariables?.background}`)
      }),
      render: vi.fn(async (_id: string, text: string) => {
        await new Promise((r) => setTimeout(r, 5))
        order.push(text)
        if (text === 'bad') throw new Error('no')
        return { svg: text } as never
      }),
    }
    await Promise.allSettled([drawDiagram(slow, 'bad', 'dark'), drawDiagram(slow, 'b', 'light')])
    expect(order).toEqual(['set #242424', 'bad', 'set #ffffff', 'b'])
  })
  it('leaves no picture of a mistake in the page, and runs nothing of the diagram', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(diagramConfig(theme)).toMatchObject({ suppressErrorRendering: true, securityLevel: 'strict' })
    }
  })
})

it('a plan has short dates, and the line of today only near it', () => {
  const plan = (from: string, to: string, format = 'YYYY-MM-DD') =>
    `gantt\n  dateFormat ${format}\n  section A\n  x :a, ${from}, 3d\n  y :b, ${to}, 2d`
  const now = Date.parse('2027-01-02')
  expect(planConfig(plan('2027-01-04', '2027-01-10'), now)).toEqual({ axisFormat: '%d.%m', today: false })
  expect(planConfig(plan('2026-02-01', '2027-03-01'), now)).toEqual({ axisFormat: '%m.%Y', today: true })
  expect(planConfig(plan('2027-01-02', '2027-01-02', 'YYYY-MM-DD HH:mm'), now).axisFormat).toBe('%H:%M')
  expect(planConfig('graph TD', now)).toEqual({ today: true })
})
