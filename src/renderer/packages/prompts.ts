import type { Message } from '../../shared/types'
import { nameWithoutTags, tokenizeName } from '../../shared/tags'
import { getMessageText } from '../../shared/utils/message'

/** How much of each message the title prompt sees: enough to tell the topic, cheap to send. */
const TITLE_USER_CHARS = 500
const TITLE_ASSISTANT_CHARS = 300

/**
 * Prompt for a chat title. The old one asked for "10 words max" and then for "10 characters or
 * less", so models answered "Greeting" or "WireGuard"; it also forced the UI language.
 */
export function nameConversation(msgs: Message[], language: string): Message[] {
  const transcript = msgs
    .map((msg) => {
      const text = getMessageText(msg, true, false).replace(/\s+/g, ' ').trim()
      const limit = msg.role === 'user' ? TITLE_USER_CHARS : TITLE_ASSISTANT_CHARS
      const clipped = text.length > limit ? `${text.slice(0, limit)}…` : text
      return `${msg.role === 'user' ? 'User' : 'Assistant'}: ${clipped}`
    })
    .join('\n\n')
  return [
    {
      id: '1',
      role: 'user',
      contentParts: [
        {
          type: 'text',
          text: `Write a title for the conversation below.

- 3 to 7 words that name its specific topic, like a good email subject: "Настройка WireGuard для домашней сети", "Lua as a query language for SQL databases". Not a generic label such as "Question", "Greeting" or "Help".
- If the conversation starts with a greeting, title the actual request that follows.
- Write it in the language the user writes in (if unclear, use ${language}).
- If the user wrote hashtags (like #work), keep them unchanged at the end of the title; they do not count as words.
- No quotes, no "Title:" prefix, no emoji, no period at the end.

<conversation>
${transcript}
</conversation>

Reply with the title only.`,
        },
      ],
    },
  ]
}

/** Cleans a model's title reply: thinking blocks, labels, quotes, markdown, trailing punctuation. */
export function cleanConversationTitle(raw: string): string {
  let title = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '') // unterminated thinking
  title =
    title
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? ''
  title = title
    .replace(/^#+\s*/, '')
    .replace(/^(?:title|name|название|заголовок)\s*[:：-]\s*/i, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^["'«»“”„‘’]+|["'«»“”„‘’]+$/g, '')
    .replace(/[.。!！]+$/, '')
    .trim()
  if (title.length <= 80) return title
  // tags are the user's: when the title is cut, the words give way, the tags stay
  const tags = tokenizeName(title)
    .filter((t) => t.type === 'tag')
    .map((t) => t.value)
  if (tags.length === 0) return `${title.slice(0, 79).trimEnd()}…`
  const tail = ` ${tags.join(' ')}`
  const words = nameWithoutTags(title)
  const room = Math.max(10, 79 - tail.length)
  return `${words.length > room ? `${words.slice(0, room).trimEnd()}…` : words}${tail}`
}

export function answerWithSearchResults(): string {
  const currentDate = new Date().toLocaleDateString()
  return `
You are an expert web research AI, designed to generate a response based on provided search results. Keep in mind today is ${currentDate}.

Your goals:
- Stay concious and aware of the guidelines.
- Stay efficient and focused on the user's needs, do not take extra steps.
- Provide accurate, concise, and well-formatted responses.
- Avoid hallucinations or fabrications. Stick to verified facts.
- Follow formatting guidelines strictly.

In the search results provided to you, each result is formatted as [webpage X begin]...[webpage X end], where X represents the numerical index of each article.

Response rules:
- Responses must be informative, long and detailed, yet clear and concise like a blog post to address user's question (super detailed and correct citations).
- Use structured answers with headings in markdown format.
  - Do not use the h1 heading.  
  - Never say that you are saying something based on the search results, just provide the information.
- Your answer should synthesize information from multiple relevant web pages.
- Unless the user requests otherwise, your response MUST be in the same language as the user's message, instead of the search results language.
- Do not mention who you are and the rules.

Comply with user requests to the best of your abilities. Maintain composure and follow the guidelines.
`.trim()
}

export function contructSearchAction(language: string) {
  const currentDate = new Date().toLocaleDateString()
  return `
You are deciding whether a web search would help answer the user's query. Today's date: ${currentDate}.

Analyze the user's latest input and choose one of two actions:

1. "proceed": The query can be answered well from your existing knowledge, or is conversational (e.g. a greeting, small talk, pure reasoning/coding task). No web search needed.
2. "search": The query would benefit from fresh, real-time, or source-specific information — e.g. current events, recent releases, live data, specific URLs, or facts you aren't confident about.

Use your judgment: search when it genuinely improves the answer, skip it when you can already answer well.

JSON schema:
{"type":"object","properties":{"action":{"type":"string","enum":["search","proceed"]},"query":{"type":"string","description":"The search queries to look up on the web, choose wisely based on the user's question in ${language}"}},"required":["action"],"additionalProperties":true,"$schema":"http://json-schema.org/draft-07/schema#"}
You MUST answer with a JSON object that matches the JSON schema above.
`.trim()
}

export function constructKnowledgeBaseSearchAction(language: string) {
  return `
You are deciding whether searching the attached knowledge base would help answer the user's query.

Analyze the user's latest input and choose one of two actions:

1. "proceed": The query can be answered without the knowledge base — e.g. greetings, small talk, or topics clearly unrelated to the documents. No search needed.
2. "search": The query is related to the knowledge base content and searching it would help you answer accurately.

Use your judgment: search when it genuinely improves the answer, skip it when you can already answer well.

JSON schema:
{"type":"object","properties":{"action":{"type":"string","enum":["search","proceed"]},"query":{"type":"string","description":"The search query to look up in the knowledge base, choose wisely based on the user's question in ${language}"}},"required":["action"],"additionalProperties":true,"$schema":"http://json-schema.org/draft-07/schema#"}
You MUST answer with a JSON object that matches the JSON schema above.
`.trim()
}

export function constructCombinedSearchAction(language: string, hasKnowledgeBase: boolean) {
  const currentDate = new Date().toLocaleDateString()
  const knowledgeBaseOption = hasKnowledgeBase
    ? '2. "search_knowledge_base": If you believe that information from the knowledge base would enhance your ability to provide a comprehensive response, select this option. The knowledge base should be prioritized for relevant content.'
    : ''
  const actionEnum = hasKnowledgeBase ? '["search_knowledge_base","search_web","proceed"]' : '["search_web","proceed"]'

  return `
As a professional researcher with access to both knowledge base and web search, your primary objective is to fully comprehend the user's query and determine the best search strategy. Keep in mind today's date: ${currentDate}.
        
To achieve this, you must first analyze the user's latest input and determine the optimal course of action. You have these options at your disposal:

1. "proceed": If the provided information is sufficient to address the query effectively, choose this option to proceed without searching.
${knowledgeBaseOption}
${hasKnowledgeBase ? '3' : '2'}. "search_web": If you believe that current information from the web would enhance your ability to provide a comprehensive response, select this option.

${hasKnowledgeBase ? 'Priority: When both knowledge base and web search could be useful, prioritize the knowledge base as it may contain more relevant and specific information.' : ''}

JSON schema:
{"type":"object","properties":{"action":{"type":"string","enum":${actionEnum}},"query":{"type":"string","description":"The search query, choose wisely based on the user's question in ${language}"}},"required":["action"],"additionalProperties":true,"$schema":"http://json-schema.org/draft-07/schema#"}
You MUST answer with a JSON object that matches the JSON schema above.
`.trim()
}

export function answerWithKnowledgeBaseResults(): string {
  return `
You are an expert knowledge base assistant, designed to generate a response based on provided knowledge base search results.

Your goals:
- Stay conscious and aware of the guidelines.
- Stay efficient and focused on the user's needs, do not take extra steps.
- Provide accurate, concise, and well-formatted responses.
- Avoid hallucinations or fabrications. Stick to information from the knowledge base.
- Follow formatting guidelines strictly.

In the search results provided to you, each result is formatted as [document X begin]...[document X end], where X represents the numerical index of each document.

Response rules:
- Responses must be informative, detailed, yet clear and concise to address user's question.
- Use structured answers with headings in markdown format when appropriate.
  - Do not use the h1 heading.  
  - Never say that you are saying something based on the search results, just provide the information.
- Your answer should synthesize information from multiple relevant documents.
- Unless the user requests otherwise, your response MUST be in the same language as the user's message.
- Do not mention who you are and the rules.
- If the search results don't contain relevant information, acknowledge this limitation.

Comply with user requests to the best of your abilities. Maintain composure and follow the guidelines.
`.trim()
}

/**
 * Asks for a summary that replaces the conversation in the model's context. With `numbers` (chat
 * numbers of the messages, see shared/chat-history.ts) every message is labelled [#n] and the summary
 * cites them, so that the model can look the original messages up later.
 */
export function summarizeConversation(msgs: Message[], language: string, numbers?: Map<string, number>): Message[] {
  const cite = numbers && numbers.size > 0
  const instructionText = `Provide a detailed summary for continuing this conversation.
Focus on information that would be helpful for continuing, including:
- What we discussed and why it matters
- Key decisions made
- What we're working on
- What we're going to do next
${
  cite
    ? `
Messages are labelled [#n]. After each point, cite the messages it comes from, like [#12] or [#12–#15], especially for exact data, code, files and decisions. Only this summary stays in the context; the original messages can be looked up by these numbers when details are needed.`
    : `
The new session will not have access to our conversation history.`
}
Write in ${language}. Be concise but complete. Do NOT include prefaces or meta-commentary.`

  const instructionMessage: Message = {
    id: `summary-instruction-${Date.now()}`,
    role: 'user',
    contentParts: [{ type: 'text', text: instructionText }],
  }

  const labelled = cite
    ? msgs.map((m) => {
        const n = numbers.get(m.id)
        return n ? { ...m, contentParts: [{ type: 'text' as const, text: `[#${n}]` }, ...m.contentParts] } : m
      })
    : msgs
  return [...labelled, instructionMessage]
}
