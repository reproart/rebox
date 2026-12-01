import { describe, expect, it } from 'vitest'
import { getCompactedHistory, numberMessages, readHistory, searchHistory } from './chat-history'
import type { Message } from './types'

const msg = (id: string, role: Message['role'], text: string, extra: Partial<Message> = {}): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text }],
  ...extra,
})

const messages: Message[] = [
  msg('s', 'system', 'You are helpful'),
  msg('a', 'user', 'Рассчитай аренду: договор на 3 года, ставка 1450 евро в месяц'),
  msg('b', 'assistant', 'Итого по договору 52 200 евро'),
  msg('c', 'user', 'Now write a Python function to parse invoices', {
    files: [{ id: 'f', name: 'inv.csv', fileType: 'text/csv' }],
  }),
  {
    id: 'd',
    role: 'assistant',
    contentParts: [
      {
        type: 'tool-call',
        state: 'result',
        toolCallId: 't',
        toolName: 'read_file',
        args: { path: 'inv.csv' },
        result: 'id,sum\n1,10',
      },
      { type: 'text', text: 'def parse_invoice(row): return row["sum"]' },
    ],
  },
  msg('sum1', 'assistant', 'Summary [#1–#4]', { isSummary: true }),
  msg('e', 'user', 'А какая была ставка?'),
]
const points = [{ summaryMessageId: 'sum1', boundaryMessageId: 'd', createdAt: 1 }]

function compacted(list: Message[], boundaryMessageId: string) {
  const history = getCompactedHistory(list, [{ summaryMessageId: 'sum', boundaryMessageId, createdAt: 1 }])
  if (!history) throw new Error('nothing compacted')
  return history
}

describe('chat history', () => {
  it('numbers messages without the system prompt and summaries', () => {
    expect([...numberMessages(messages).entries()]).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
      ['d', 4],
      ['e', 5],
    ])
  })

  it('takes the messages up to the latest boundary', () => {
    const history = getCompactedHistory(messages, points)
    expect(history?.last).toBe(4)
    expect(history?.messages.map((m) => m.message.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(getCompactedHistory(messages, undefined)).toBeNull()
    expect(getCompactedHistory(messages, [{ ...points[0], boundaryMessageId: 'gone' }])).toBeNull()
  })

  it('finds word forms, numbers and tool output', () => {
    const history = compacted(messages, 'd')
    expect(searchHistory(history, 'договора ставка')[0].n).toBe(1)
    expect(searchHistory(history, '1450')[0].snippet).toContain('1450 евро')
    expect(searchHistory(history, 'invoice').map((h) => h.n)).toEqual([3, 4])
    expect(searchHistory(history, 'inv.csv').map((h) => h.n)).toContain(4)
    expect(searchHistory(history, 'kubernetes')).toEqual([])
    // only the compacted part is searched: #5 is in the context anyway
    expect(searchHistory(history, 'какая')).toEqual([])
  })

  it('cuts the snippet where the query words are, not at the first partial match', () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      i === 6
        ? '| 7 | Eta | Ingrid Bergman | Oslo |'
        : i === 32
          ? '| 33 | Iota | Tomas Berg | Gothenburg |'
          : `| ${i + 1} | x | Person ${i} | City |`
    )
    const history = compacted([msg('t', 'assistant', rows.join('\n'))], 't')
    expect(searchHistory(history, 'Tomas Berg')[0].snippet).toContain('Tomas Berg | Gothenburg')
    expect(searchHistory(history, 'Berg Gothenburg')[0].snippet).toContain('Tomas Berg | Gothenburg')
  })

  it('reads messages in full, with tool calls and files', () => {
    const history = compacted(messages, 'd')
    const text = readHistory(history, 3, 4)
    expect(text).toContain('[#3] user')
    expect(text).toContain('[attached file: inv.csv]')
    expect(text).toContain('[tool read_file(path: inv.csv) → id,sum\n1,10]')
    expect(text).toContain('def parse_invoice')
    expect(readHistory(history, 9)).toMatch(/only 4 messages/)
  })

  it('continues a long message by offset', () => {
    const long = [msg('x', 'user', 'a'.repeat(50_000)), msg('y', 'assistant', 'ok')]
    const history = compacted(long, 'y')
    const first = readHistory(history, 1, 2)
    expect(first).toMatch(/read it alone with from=1, offset=40000/)
    expect(first).not.toContain('[#2]')
    expect(readHistory(history, 1, 1, 40_000)).toContain('(from character 40000)')
  })
})
