import {
  DELIVERY_MAX_CHARS,
  Gate,
  type IncomingEvent,
  modelMessage,
  type Publish,
  publishAllowed,
  QUEUE_MAX,
  READ_SETTLE_MS,
  type Reaction,
  type ReactionInput,
  type ReactionModelResult,
  type ReactionModelRun,
  type ReactionRun,
  readDecision,
  readsSnapshot,
  type TopicValue,
  topicMatches,
} from '../../shared/reactions'
import type { ScriptInput, ScriptOutcome } from './sandbox'
import { scriptEvent, scriptTopics } from './sandbox'

/**
 * What happens to an event (see shared/reactions.ts): the gate, then each matching reaction's chain, one event at a
 * time per reaction (at most QUEUE_MAX waiting). Everything outside comes in through `EngineDeps`, so the tests need
 * no broker, no window and no sandbox.
 */

export type ModelRequest = Omit<ReactionModelRun, 'runId'>
export type ModelResult = ReactionModelResult

export interface EngineDeps {
  reactions(): Reaction[]
  publishAllowedTopics(): string[]
  runScript(code: string, input: ScriptInput): Promise<ScriptOutcome>
  loadState(id: string): Record<string, unknown>
  saveState(id: string, state: Record<string, unknown>): void
  /** `from`: the reaction's name, for the journal */
  publish(p: Publish, from: string): Promise<void>
  /** false when Telegram is not connected */
  notifyTelegram(text: string): Promise<boolean>
  notifyDesktop(title: string, body: string): void
  runModel(req: ModelRequest): Promise<ModelResult>
  saveRun(id: string, run: ReactionRun): void
  now(): number
  /**
   * From when the retained messages of the topics this reaction reads are in: a while after the broker confirmed the
   * subscriptions (Infinity while one is not confirmed yet)
   */
  readsReadyAt(reaction: Reaction): number
  /** Why some of the topics it reads cannot be read (the broker refused the subscription), if so */
  readsRefused(reaction: Reaction): string | undefined
  sleep(ms: number): Promise<void>
  log(message: string, err?: unknown): void
}

/** The topics read for all reactions together; a filter as wide as `#` should not fill the memory */
const VALUES_MAX = 5_000
/** An event never waits longer than this for the topics it reads */
const READ_WAIT_MAX_MS = 2 * READ_SETTLE_MS

type Snapshot = ReturnType<typeof readsSnapshot>

interface Queued {
  event: IncomingEvent
  /** the topics the reaction reads, as they were when the event came (unset: taken when it runs, see run) */
  topics?: Snapshot
}

/** One step of a test run, for the editor and the model's reaction_test */
export interface TestStep {
  step: 'pre' | 'model' | 'post' | 'deliver'
  ok: boolean
  /** what the step gave: the script's value, the text going on, or what would be delivered */
  result?: unknown
  error?: string
  log?: string
  state?: Record<string, unknown>
  publish?: Publish[]
  /** why some of `publish` (or the delivery to MQTT) would not go out */
  refused?: string[]
  /** the first script step: the topics the scripts got (payloads cut) */
  topics?: Record<string, string>
  /** ...those of them given for the test, not taken from the broker */
  given?: string[]
  /** ...and what to know about the others */
  note?: string
  /** a series of messages: which one this step belongs to, from 1 */
  message?: number
}

export type TestDraft = Pick<ReactionInput, 'pre' | 'prompt' | 'post' | 'topic' | 'reads' | 'delivery'>

/** A value for a test: the text, or the text with how old it is and whether the broker had kept it */
export type GivenTopic = string | { payload: string; retained?: boolean; age_seconds?: number }

export interface TestSample {
  topic: string
  payload: string
  state?: Record<string, unknown>
  answer?: string
  topics?: Record<string, GivenTopic>
  more?: { topic?: string; payload: string }[]
  /** values read from the broker for this test */
  live?: ReadonlyMap<string, TopicValue>
  note?: string
  /** the reaction tested, when it exists: it is not its own loop */
  id?: string
}

/** Messages in one test */
export const TEST_MESSAGES_MAX = 20

const cut = (text: string, n = 300) => (text.length > n ? `${text.slice(0, n - 1)}…` : text)

export class ReactionEngine {
  private gate = new Gate()
  private queues = new Map<string, Queued[]>()
  /** the last message on each topic some reaction reads */
  private values = new Map<string, TopicValue>()
  private valuesFull = false
  private running = new Set<string>()
  /** reactions whose last run failed: the failure is said once, not for every event */
  private failing = new Set<string>()

  constructor(private deps: EngineDeps) {}

  /** An event from a source: every enabled reaction whose topic matches gets it (after the gate) */
  onEvent(event: IncomingEvent) {
    const reactions = this.deps.reactions()
    this.remember(event, reactions)
    for (const reaction of reactions) {
      if (!reaction.enabled || !topicMatches(reaction.topic, event.topic)) continue
      const reason = this.gate.skipReason(reaction, event, this.deps.now())
      if (reason) {
        // retained and unchanged messages are not news: only a pause is worth showing
        if (reason === 'pause') this.record(reaction, event, { status: 'skipped', detail: 'pause' })
        continue
      }
      const queue = this.queues.get(reaction.id) ?? []
      if (queue.length >= QUEUE_MAX) {
        this.record(reaction, event, { status: 'skipped', detail: 'queue full' })
        continue
      }
      // the values are taken now, not when the queue gets to the event: what the scripts decide on is what was true
      // when the message came
      queue.push({ event, ...(this.readsReady(reaction) ? { topics: this.snapshot(reaction) } : {}) })
      this.queues.set(reaction.id, queue)
      void this.drain(reaction.id)
    }
  }

  /** Keeps the message when a reaction reads its topic; an empty one is the broker's way of removing a value */
  private remember(event: IncomingEvent, reactions: Reaction[]) {
    if (!reactions.some((r) => r.enabled && r.reads?.some((f) => topicMatches(f, event.topic)))) return
    if (event.payload === '') {
      this.values.delete(event.topic)
      return
    }
    if (!this.values.has(event.topic) && this.values.size >= VALUES_MAX) {
      if (!this.valuesFull) this.deps.log(`reactions: more than ${VALUES_MAX} topics to read; the rest are not kept`)
      this.valuesFull = true
      return
    }
    this.values.set(event.topic, { payload: event.payload, at: event.at, retained: event.retained })
  }

  /** After a new connection the broker sends its retained messages again: what was kept before may be gone */
  clearValues() {
    this.values.clear()
    this.valuesFull = false
  }

  /** Drops the values no reaction reads any more */
  forgetUnread() {
    const reads = this.deps.reactions().flatMap((r) => (r.enabled ? (r.reads ?? []) : []))
    for (const topic of [...this.values.keys()]) {
      if (!reads.some((f) => topicMatches(f, topic))) this.values.delete(topic)
    }
    this.valuesFull = false
  }

  /** The kept messages on the topics (filters) given, for the window's tests */
  valuesOf(reads: string[]): Snapshot {
    return readsSnapshot(this.values, reads)
  }

  private readsReady(reaction: Reaction): boolean {
    return !reaction.reads?.length || this.deps.readsReadyAt(reaction) <= this.deps.now()
  }

  private snapshot(reaction: Reaction): Snapshot {
    return readsSnapshot(this.values, reaction.reads ?? [])
  }

  /** Resolves when nothing is queued or running (tests) */
  async idle(): Promise<void> {
    while (this.running.size > 0 || [...this.queues.values()].some((q) => q.length > 0)) {
      await new Promise((r) => setTimeout(r, 5))
    }
  }

  private async drain(id: string) {
    if (this.running.has(id)) return
    this.running.add(id)
    try {
      for (;;) {
        const item = this.queues.get(id)?.shift()
        if (!item) break
        const { event } = item
        // the reaction as it is now: it may have been changed, paused or deleted while the event waited
        const reaction = this.deps.reactions().find((r) => r.id === id)
        if (!reaction?.enabled) continue
        try {
          await this.run(reaction, event, item.topics)
        } catch (err) {
          this.deps.log(`reaction ${reaction.name}: failed`, err)
          this.fail(reaction, event, err instanceof Error ? err.message : String(err))
        }
      }
    } finally {
      this.running.delete(id)
    }
  }

  private record(reaction: Reaction, event: IncomingEvent, run: Omit<ReactionRun, 'at' | 'topic' | 'payload'>) {
    this.deps.saveRun(reaction.id, {
      at: this.deps.now(),
      topic: event.topic,
      payload: cut(event.payload, 200),
      ...run,
    })
  }

  private fail(reaction: Reaction, event: IncomingEvent, error: string, sessionId?: string) {
    this.record(reaction, event, {
      status: 'error',
      detail: cut(error, 500),
      ...(sessionId ? { sessionId } : {}),
    })
    if (!this.failing.has(reaction.id)) {
      this.failing.add(reaction.id)
      this.deps.notifyDesktop(reaction.name, `The reaction failed: ${cut(error, 200)}`)
    }
  }

  /** Publishes what is allowed; returns how many went out and what was refused or failed */
  private async publishAll(reaction: Reaction, list: Publish[]): Promise<{ done: number; problems: string[] }> {
    const problems: string[] = []
    let done = 0
    for (const p of list) {
      const ok = publishAllowed(p.topic, this.deps.publishAllowedTopics(), this.deps.reactions())
      if (!ok.ok) {
        problems.push(ok.error)
        continue
      }
      try {
        await this.deps.publish(p, reaction.name)
        done++
      } catch (err) {
        problems.push(`${p.topic}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    return { done, problems }
  }

  /** Sends the result where the reaction says; returns what went wrong, if anything */
  private async deliver(reaction: Reaction, text: string): Promise<string[]> {
    const body = text.slice(0, DELIVERY_MAX_CHARS)
    const problems: string[] = []
    if (reaction.delivery.telegram) {
      const sent = await this.deps.notifyTelegram(`⚡ ${reaction.name}\n\n${body}`).catch(() => false)
      if (!sent) problems.push('not sent to Telegram (is it connected?)')
    }
    if (reaction.delivery.mqttTopic) {
      problems.push(
        ...(await this.publishAll(reaction, [{ topic: reaction.delivery.mqttTopic, payload: body }])).problems
      )
    }
    if (reaction.delivery.notify) this.deps.notifyDesktop(reaction.name, cut(body, 500))
    return problems
  }

  private async run(reaction: Reaction, event: IncomingEvent, taken?: Snapshot) {
    let snapshot = taken
    if (reaction.reads?.length && !snapshot) {
      // the event came right after subscribing: the broker's retained messages may still be on their way
      const until = this.deps.now() + READ_WAIT_MAX_MS
      while (!this.readsReady(reaction) && this.deps.now() < until) {
        const ready = this.deps.readsReadyAt(reaction)
        // not confirmed yet: looked at again in a moment
        await this.deps.sleep(
          Math.min(ready === Number.POSITIVE_INFINITY ? 250 : ready - this.deps.now(), READ_SETTLE_MS)
        )
      }
      if (this.readsReady(reaction)) snapshot = this.snapshot(reaction)
    }
    // without the values the script would take "not known" for "no value": better no decision than such a one
    const refused = reaction.reads?.length ? this.deps.readsRefused(reaction) : undefined
    if (refused) return this.fail(reaction, event, `reads: ${refused}`)
    if (reaction.reads?.length && !snapshot) {
      return this.fail(reaction, event, 'reads: the broker has not confirmed the subscription to the topics it reads')
    }
    if (snapshot && !snapshot.ok) return this.fail(reaction, event, `reads: ${snapshot.error}`)
    const topics = snapshot?.ok ? scriptTopics(snapshot.topics) : {}
    const sEvent = scriptEvent(event)
    let state = this.deps.loadState(reaction.id)
    const problems: string[] = []
    let published = 0
    let text = event.payload
    let sessionId: string | undefined
    let final: string | undefined

    const finish = (status: ReactionRun['status'], detail: string) => {
      this.deps.saveState(reaction.id, state)
      if (status !== 'error') this.failing.delete(reaction.id)
      const extra = [published ? `published ${published}` : '', ...problems].filter(Boolean).join('; ')
      this.record(reaction, event, {
        status,
        detail: cut([detail, extra].filter(Boolean).join(' · '), 500),
        ...(sessionId ? { sessionId } : {}),
      })
    }

    if (reaction.pre) {
      const out = await this.deps.runScript(reaction.pre, { event: sEvent, topics, state })
      if (!out.ok) return this.fail(reaction, event, `pre script: ${out.error}`)
      state = out.state
      const decision = readDecision(out.value, event.payload)
      if ('error' in decision) return this.fail(reaction, event, `pre script: ${decision.error}`)
      if (decision.publish.length) {
        const out = await this.publishAll(reaction, decision.publish)
        published += out.done
        problems.push(...out.problems)
      }
      if (decision.send !== undefined) {
        problems.push(...(await this.deliver(reaction, decision.send)))
        return finish('delivered', cut(decision.send))
      }
      if (decision.skip) return finish(published ? 'delivered' : 'silent', '')
      text = decision.text ?? event.payload
    }

    let answer = text
    if (reaction.prompt) {
      if (!this.gate.takeModelRun(reaction.id, this.deps.now())) return finish('skipped', 'hourly limit of model runs')
      const result = await this.deps.runModel({ reaction, message: modelMessage(reaction.prompt, event, text) })
      sessionId = result.sessionId
      if (!result.ok) return this.fail(reaction, event, `model: ${result.error}`, sessionId)
      answer = result.answer
    }

    if (reaction.post) {
      const out = await this.deps.runScript(reaction.post, { event: sEvent, topics, state, answer })
      if (!out.ok) return this.fail(reaction, event, `post script: ${out.error}`, sessionId)
      state = out.state
      const decision = readDecision(out.value, answer)
      if ('error' in decision) return this.fail(reaction, event, `post script: ${decision.error}`, sessionId)
      if (decision.publish.length) {
        const out = await this.publishAll(reaction, decision.publish)
        published += out.done
        problems.push(...out.problems)
      }
      final = decision.send ?? (decision.skip ? undefined : decision.text)
    } else {
      final = answer
    }

    if (final === undefined || !final.trim()) return finish(published ? 'delivered' : 'silent', '')
    const targets = reaction.delivery.telegram || reaction.delivery.notify || !!reaction.delivery.mqttTopic
    problems.push(...(await this.deliver(reaction, final)))
    return finish(targets ? 'delivered' : 'silent', cut(final))
  }

  /**
   * Runs a reaction's scripts on a sample message without publishing or delivering anything and without keeping the
   * state: what the editor's "Test" and the model's reaction_test show. The model is not asked: `answer` stands in
   * for its answer (by default, what the pre script gave). The topics it reads are the ones kept now (`live` adds
   * those of a draft, which nothing reads yet), with `sample.topics` over them (an empty text removes one). What it
   * would publish is checked as a real run checks it. `sample.more`: more messages after the first, one after
   * another, each with the state the one before left, for a hysteresis or a counter.
   */
  async test(reaction: TestDraft, sample: TestSample): Promise<TestStep[]> {
    const now = this.deps.now()
    const values = new Map([...this.values, ...(sample.live ?? [])])
    const given = new Set<string>()
    for (const [name, value] of Object.entries(sample.topics ?? {})) {
      const v = typeof value === 'object' && value !== null ? value : { payload: value }
      const payload = String(v.payload ?? '')
      if (payload === '') values.delete(name)
      else {
        const age = Math.max(0, Number(v.age_seconds) || 0) * 1000
        values.set(name, { payload, at: now - age, retained: v.retained === true })
        given.add(name)
      }
    }
    const messages = [{ topic: sample.topic, payload: sample.payload }, ...(sample.more ?? [])].slice(
      0,
      TEST_MESSAGES_MAX
    )
    let state = sample.state ?? {}
    const steps: TestStep[] = []
    for (const [n, m] of messages.entries()) {
      const topic = m.topic?.trim() || sample.topic
      const reads = (reaction.reads ?? []).filter((f): f is string => typeof f === 'string' && f.trim() !== '')
      // a message on a topic it reads changes the value, as in a real run
      if (reads.some((f) => topicMatches(f, topic))) {
        if (m.payload === '') values.delete(topic)
        else values.set(topic, { payload: m.payload, at: now, retained: false })
        given.add(topic)
      }
      const one = await this.testMessage(
        reaction,
        { ...sample, topic, payload: m.payload },
        { values, reads, given, state }
      )
      state = one.state
      steps.push(...one.steps.map((step) => (messages.length > 1 ? { ...step, message: n + 1 } : step)))
    }
    if (steps[0] && sample.note) steps[0].note = sample.note
    return steps
  }

  private async testMessage(
    reaction: TestDraft,
    sample: TestSample,
    from: { values: Map<string, TopicValue>; reads: string[]; given: Set<string>; state: Record<string, unknown> }
  ): Promise<{ steps: TestStep[]; state: Record<string, unknown> }> {
    const { reads } = from
    let state = from.state
    const now = this.deps.now()
    const event: IncomingEvent = {
      source: 'mqtt',
      topic: sample.topic,
      payload: sample.payload,
      retained: false,
      at: now,
    }
    const sEvent = scriptEvent(event)
    const steps: TestStep[] = []
    const done = (...more: TestStep[]) => ({ steps: [...steps, ...more], state })
    const snapshot = readsSnapshot(from.values, reads)
    if (!snapshot.ok) return done({ step: 'pre', ok: false, error: `reads: ${snapshot.error}` })
    const topics = scriptTopics(snapshot.topics)
    const seen = reads.length
      ? {
          topics: Object.fromEntries(Object.entries(snapshot.topics).map(([k, v]) => [k, cut(v.payload, 200)])),
          ...(Object.keys(snapshot.topics).some((k) => from.given.has(k))
            ? { given: Object.keys(snapshot.topics).filter((k) => from.given.has(k)) }
            : {}),
        }
      : {}
    const loops = [
      ...this.deps.reactions().filter((r) => r.id !== sample.id),
      { topic: reaction.topic ?? sample.topic, enabled: true },
    ]
    const refused = (list: Publish[]) => {
      const problems = list.flatMap((p) => {
        const ok = publishAllowed(p.topic, this.deps.publishAllowedTopics(), loops)
        return ok.ok ? [] : [ok.error]
      })
      return problems.length ? { refused: problems } : {}
    }
    const delivered = (result: string): TestStep => ({
      step: 'deliver',
      ok: true,
      result,
      ...(reaction.delivery?.mqttTopic ? refused([{ topic: reaction.delivery.mqttTopic, payload: result }]) : {}),
    })
    let text = sample.payload
    if (reaction.pre?.trim()) {
      const out = await this.deps.runScript(reaction.pre, { event: sEvent, topics, state })
      if (!out.ok) return done({ step: 'pre', ok: false, error: out.error, log: out.log, ...seen })
      state = out.state
      const d = readDecision(out.value, sample.payload)
      if ('error' in d) {
        return done({ step: 'pre', ok: false, error: d.error, log: out.log, result: out.value, ...seen })
      }
      steps.push({
        step: 'pre',
        ok: true,
        result: out.value,
        log: out.log,
        state,
        publish: d.publish,
        ...refused(d.publish),
        ...seen,
      })
      if (d.send !== undefined) return done(delivered(d.send))
      if (d.skip) return done()
      text = d.text ?? sample.payload
    }
    let answer = text
    if (reaction.prompt?.trim()) {
      answer = sample.answer ?? text
      steps.push({
        step: 'model',
        ok: true,
        result:
          sample.answer === undefined
            ? `(not asked in a test; the post script gets this text instead) ${cut(text, 200)}`
            : answer,
      })
    }
    if (reaction.post?.trim()) {
      const first = reaction.pre?.trim() ? {} : seen
      const out = await this.deps.runScript(reaction.post, { event: sEvent, topics, state, answer })
      if (!out.ok) return done({ step: 'post', ok: false, error: out.error, log: out.log, ...first })
      state = out.state
      const d = readDecision(out.value, answer)
      if ('error' in d) {
        return done({ step: 'post', ok: false, error: d.error, log: out.log, result: out.value, ...first })
      }
      steps.push({
        step: 'post',
        ok: true,
        result: out.value,
        log: out.log,
        state,
        publish: d.publish,
        ...refused(d.publish),
        ...first,
      })
      const final = d.send ?? (d.skip ? undefined : d.text)
      if (final !== undefined) steps.push(delivered(final))
      return done()
    }
    steps.push(delivered(answer))
    return done()
  }
}
