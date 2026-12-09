import { describe, expect, it } from 'vitest'
import {
  chatDocuments,
  getCompactedHistory,
  getHiddenHistory,
  numberMessages,
  readHistory,
  searchChats,
  searchHistory,
  wholeHistory,
} from './chat-history'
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

describe('what the model cannot see', () => {
  const chat: Message[] = [
    msg('s', 'system', 'You are helpful'),
    msg('a', 'user', 'first question about invoices'),
    msg('b', 'assistant', 'first answer'),
    msg('c', 'user', 'second question'),
    msg('d', 'assistant', 'second answer'),
    msg('e', 'user', 'third question'),
  ]

  it('is nothing when the model gets everything', () => {
    expect(getHiddenHistory(chat, chat)).toBeNull()
  })

  it('is what the context limit cut off, without any compaction', () => {
    const context = [chat[0], chat[4], chat[5]]
    const hidden = getHiddenHistory(chat, context)
    expect(hidden?.messages.map((m) => [m.n, m.message.id])).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
    ])
    expect(hidden?.last).toBe(3)
  })

  it('is what compaction took out, and the summary itself is not part of it', () => {
    const list = [...chat.slice(0, 4), msg('sum', 'assistant', 'summary', { isSummary: true }), chat[4], chat[5]]
    const context = [list[4], list[5], list[6]]
    expect(getHiddenHistory(list, context)?.messages.map((m) => m.message.id)).toEqual(['a', 'b', 'c'])
  })

  it('skips error messages, which were never content', () => {
    const list = [...chat, msg('x', 'assistant', 'failed', { error: 'boom' })]
    expect(getHiddenHistory(list, [chat[0], chat[5]])?.messages.map((m) => m.message.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('is searchable and readable like a compacted part', () => {
    const hidden = getHiddenHistory(chat, [chat[0], chat[5]])
    if (!hidden) throw new Error('nothing hidden')
    expect(searchHistory(hidden, 'invoices')[0].n).toBe(1)
    expect(readHistory(hidden, 2, 2)).toContain('first answer')
  })
})

describe('search across chats', () => {
  const chatA = chatDocuments('A', 'Rent', [
    msg('1', 'user', 'Рассчитай аренду: ставка 1450 евро в месяц', { timestamp: Date.UTC(2026, 10, 3) }),
    msg('2', 'assistant', 'Итого 52 200 евро', { timestamp: Date.UTC(2026, 10, 3) }),
  ])
  const chatB = chatDocuments('B', 'Python', [
    msg('1', 'user', 'parse invoices with pandas'),
    msg('sum', 'assistant', 'summary of invoices', { isSummary: true }),
    msg('2', 'assistant', 'use read_csv for the invoices file'),
  ])
  const docs = [...chatA, ...chatB]

  it('numbers messages like the chat and leaves summaries out', () => {
    expect(chatB.map((d) => d.n)).toEqual([1, 2])
  })

  it('finds a message with its chat, number and date', () => {
    const [hit] = searchChats(docs, 'аренда ставка')
    expect(hit).toMatchObject({ chat: 'Rent', chatId: 'A', n: 1, role: 'user', date: '2026-11-03' })
    expect(hit.snippet).toContain('1450')
  })

  it('ranks the rarer word higher across the whole corpus', () => {
    const hits = searchChats(docs, 'invoices pandas')
    expect(hits[0]).toMatchObject({ chatId: 'B', n: 1 })
  })

  it('drops a message that has only a common word of a longer query, keeps one with a rare word', () => {
    const chats = [
      ...chatDocuments('P', 'Rebox', [msg('1', 'user', 'Сделай обзор проекта Rebox: что в нём есть')]),
      ...chatDocuments('Q', 'Work', [msg('1', 'user', 'Сдай проект в понедельник')]),
      ...chatDocuments('R', 'Plans', [msg('1', 'user', 'Отчёт по проекту готов')]),
    ]
    // the chats that only say "проект" are not what "Rebox обзор проект" asks for
    expect(searchChats(chats, 'Rebox обзор проект').map((h) => h.chatId)).toEqual(['P'])
    // but a single-word query still finds all of them
    expect(
      searchChats(chats, 'проект')
        .map((h) => h.chatId)
        .sort()
    ).toEqual(['P', 'Q', 'R'])
    // and a rare word alone in a message is not lost behind a message with two common ones
    const rare = [
      ...chatDocuments('X', 'x', [msg('1', 'user', 'ошибка E1042: checkpoint stalled')]),
      ...chatDocuments('Y', 'y', [msg('1', 'user', 'ошибка при запуске, запуск не удался')]),
      ...chatDocuments('Z', 'z', [msg('1', 'user', 'ошибка запуска сервера')]),
    ]
    expect(searchChats(rare, 'ошибка запуск E1042').map((h) => h.chatId)).toContain('X')
  })

  it('finds nothing for a word that is not there, and is safe with odd input', () => {
    expect(searchChats(docs, 'kubernetes')).toEqual([])
    expect(searchChats(docs, '   ')).toEqual([])
    expect(searchChats(docs, '(((')).toEqual([])
  })

  it('reads a whole chat by message numbers', () => {
    const whole = wholeHistory([
      msg('x', 'user', 'hello'),
      msg('sum', 'assistant', 's', { isSummary: true }),
      msg('y', 'assistant', 'hi'),
    ])
    expect(whole.last).toBe(2)
    expect(readHistory(whole, 1, 2)).toContain('hi')
  })

  it('cuts a long message for the index but not for reading', () => {
    const long = 'word '.repeat(5000)
    const [doc] = chatDocuments('C', 'Long', [msg('1', 'user', long)])
    expect(doc.text.length).toBeLessThan(long.length)
  })
})

describe('the second pass card in searchable text', () => {
  it('is left out: the final answer is what is searched', () => {
    const reply: Message = {
      id: 'r',
      role: 'assistant',
      contentParts: [
        {
          type: 'tool-call',
          state: 'result',
          toolCallId: 'sp',
          toolName: 'second_pass',
          args: {},
          result: { report: 'REPORT-WORD', rebox_ui: { draft: 'DRAFT-WORD' } },
        },
        { type: 'text', text: 'Final answer about invoices.' },
      ],
    }
    const [doc] = chatDocuments('A', 'Chat', [reply])
    expect(doc.text).toContain('Final answer')
    expect(doc.text).not.toContain('REPORT-WORD')
    expect(doc.text).not.toContain('DRAFT-WORD')
  })
})
