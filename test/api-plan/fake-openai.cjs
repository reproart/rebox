#!/usr/bin/env node
/**
 * A scripted OpenAI-compatible model for the API test plan (docs/api-test-plan.md): the answers do not depend on any
 * real model, so the tests can check what Rebox sends and what it does with the answer, not how clever a model is.
 *
 *   node test/api-plan/fake-openai.cjs [port]        (default 8899; set the provider's API host to http://127.0.0.1:8899)
 *
 * What it does with the user's words (the text before the per-request block, which ends the last user message):
 *   - plain text                 answers "ECHO: <the words>"
 *   - [[slow:2000]]              waits that many milliseconds before answering (to hold a chat busy)
 *   - [[fail:429]]               answers with that HTTP status and an error body
 *   - [[count]]                 answers "ANSWER #n" with n growing at every request (answers that differ, for the versions of an answer)
 *   - [[say:TEXT]]              answers exactly TEXT (for the note editor's commands and tag suggestions: put it in the note)
 *   - [[tool:NAME:{"a":1}]]      first asks for the tool NAME with those arguments, and after the tool's result answers
 *                                "TOOL-RESULT-SEEN: <the first 60 characters of the result>"
 *   - the last message is a tool result: answers as above.
 *   - /images/generations and /images/edits answer with the picture in $FAKE_IMAGE (default: one grey pixel)
 * Every request it receives is also written, one JSON per line, to $FAKE_OPENAI_LOG (default ./fake-openai.log).
 */
const http = require('node:http')
const fs = require('node:fs')

const port = Number(process.argv[2] || process.env.PORT || 8899)
let answerCount = 0
const logFile = process.env.FAKE_OPENAI_LOG || 'fake-openai.log'
// the per-request block of Rebox is the last part of the newest user message and begins with this
const TAIL_MARKER = '\n\n---\n[Rebox context for this request'

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content || [])
        .filter((p) => p && p.type === 'text')
        .map((p) => p.text)
        .join('\n')

function userWords(messages) {
  const last = [...messages].reverse().find((m) => m.role === 'user')
  const text = textOf(last && last.content)
  const i = text.lastIndexOf(TAIL_MARKER)
  return i >= 0 ? text.slice(0, i) : text
}

function chunk(delta, finish) {
  return `data: ${JSON.stringify({
    id: 'fake-1',
    object: 'chat.completion.chunk',
    model: 'fake',
    choices: [{ index: 0, delta, finish_reason: finish || null }],
  })}\n\n`
}

http
  .createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', async () => {
      if (req.url.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake', object: 'model' }] }))
      }
      if (/\/images\/(generations|edits)$/.test(req.url)) {
        // the bytes of an uploaded picture are not logged, only how many there were
        const words = /name="prompt"\r\n\r\n([\s\S]*?)\r\n--/.exec(body)
        const asked = body.startsWith('{') ? JSON.parse(body) : { prompt: words && words[1], bytes: body.length }
        fs.appendFileSync(logFile, `${JSON.stringify({ url: req.url, ...asked })}\n`)
        if (/\[\[refuse\]\]/.test(asked.prompt || '')) {
          res.writeHead(400, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ error: { message: 'Your request was rejected by the safety system.' } }))
        }
        const grey = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNsaGj4DwAFhAKAjM1mJgAAAABJRU5ErkJggg=='
        const picture = process.env.FAKE_IMAGE ? fs.readFileSync(process.env.FAKE_IMAGE).toString('base64') : grey
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ created: 1, data: [{ b64_json: picture }] }))
      }
      let json = {}
      try {
        json = JSON.parse(body)
      } catch {}
      if (!req.url.includes('/chat/completions')) {
        res.writeHead(404)
        return res.end('{}')
      }
      const messages = json.messages || []
      if (process.env.FAKE_DUMP_BODY) fs.writeFileSync(process.env.FAKE_DUMP_BODY, JSON.stringify({ ...json, messages: undefined, tools: json.tools ? `(${json.tools.length} tools)` : undefined }, null, 1))
      // FAKE_REJECT_EFFORT=high: a server that does not take that reasoning effort (vLLM's words)
      if (process.env.FAKE_REJECT_EFFORT && json.reasoning_effort === process.env.FAKE_REJECT_EFFORT) {
        fs.appendFileSync(logFile, `${JSON.stringify({ at: Date.now(), effort: json.reasoning_effort, rejected: true, tools: [], messages: [] })}\n`)
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end(
          JSON.stringify({
            error: {
              message: `Unexpected reasoning effort ${json.reasoning_effort}. Supported types are xhigh (default), medium, and low.`,
              type: 'BadRequestError',
              param: null,
              code: 400,
            },
          })
        )
      }
      fs.appendFileSync(logFile, `${JSON.stringify({ at: Date.now(), effort: json.reasoning_effort, tools: (json.tools || []).map((t) => t.function && t.function.name), messages })}\n`)

      const last = messages[messages.length - 1] || {}
      const words = userWords(messages)
      const fail = /\[\[fail:(\d{3})\]\]/.exec(words)
      if (fail && last.role !== 'tool') {
        res.writeHead(Number(fail[1]), { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ error: { message: `scripted failure ${fail[1]}`, type: 'fake_error' } }))
      }
      const slow = /\[\[slow:(\d+)\]\]/.exec(words)
      if (slow && last.role !== 'tool') await new Promise((r) => setTimeout(r, Number(slow[1])))

      // [[usage:INPUT:CACHED]]: the answer reports that many input tokens, that many of them from the prompt cache
      const u = /\[\[usage:(\d+):(\d+)\]\]/.exec(words)
      const usage = u
        ? {
            prompt_tokens: Number(u[1]),
            completion_tokens: 5,
            total_tokens: Number(u[1]) + 5,
            prompt_tokens_details: { cached_tokens: Number(u[2]) },
          }
        : { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }

      let text = null
      let call = null
      if (last.role === 'tool') {
        text = `TOOL-RESULT-SEEN: ${String(textOf(last.content)).slice(0, 60)}`
      } else {
        const say = /\[\[say:([\s\S]*?)\]\]/.exec(words)
        const counted = /\[\[count\]\]/.test(words)
        const tool = /\[\[tool:([^:\]]+):(\{.*?\})\]\]/.exec(words)
        if (say) text = say[1]
        else if (counted) text = `ANSWER #${++answerCount}`
        else if (tool) call = { name: tool[1], args: tool[2] }
        else text = `ECHO: ${words.replace(/\[\[[^\]]*\]\]/g, '').trim()}`
      }

      if (!json.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(
          JSON.stringify({
            id: 'fake-1',
            object: 'chat.completion',
            model: 'fake',
            choices: [
              {
                index: 0,
                finish_reason: call ? 'tool_calls' : 'stop',
                message: call
                  ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: call.name, arguments: call.args } }] }
                  : { role: 'assistant', content: text },
              },
            ],
            usage,
          })
        )
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (call) {
        res.write(chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: call.name, arguments: call.args } }] }))
        res.write(chunk({}, 'tool_calls'))
      } else {
        res.write(chunk({ role: 'assistant', content: text }))
        res.write(chunk({}, 'stop'))
      }
      if (u) res.write(`data: ${JSON.stringify({ id: 'fake-1', object: 'chat.completion.chunk', model: 'fake', choices: [], usage })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  .listen(port, '127.0.0.1', () => console.log(`fake model on http://127.0.0.1:${port}`))
