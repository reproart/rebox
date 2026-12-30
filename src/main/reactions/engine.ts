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
}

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
        if (reason === 'pause') this.record(reaction, { status: 'skipped', topic: event.topic, detail: 'pause' })
        continue
      }
      const queue = this.queues.get(reaction.id) ?? []
      if (queue.length >= QUEUE_MAX) {
        this.record(reaction, { status: 'skipped', topic: event.topic, detail: 'queue full' })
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

  private record(reaction: Reaction, run: Omit<ReactionRun, 'at'>) {
    this.deps.saveRun(reaction.id, { at: this.deps.now(), ...run })
  }

  private fail(reaction: Reaction, event: IncomingEvent, error: string, sessionId?: string) {
    this.record(reaction, {
      status: 'error',
      topic: event.topic,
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
      const wait = Math.min(this.deps.readsReadyAt(reaction) - this.deps.now(), READ_WAIT_MAX_MS)
      if (wait > 0) await this.deps.sleep(wait)
      snapshot = this.snapshot(reaction)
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
      this.record(reaction, {
        status,
        topic: event.topic,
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
   * for its answer (by default, what the pre script gave). The topics it reads are the ones kept now, with
   * `sample.topics` over them (an empty text removes one). What it would publish is checked as a real run checks it.
   */
  async test(
    reaction: Pick<ReactionInput, 'pre' | 'prompt' | 'post' | 'topic' | 'reads' | 'delivery'>,
    sample: {
      topic: string
      payload: string
      state?: Record<string, unknown>
      answer?: string
      topics?: Record<string, string>
      /** the reaction tested, when it exists: it is not its own loop */
      id?: string
    }
  ): Promise<TestStep[]> {
    const now = this.deps.now()
    const event: IncomingEvent = {
      source: 'mqtt',
      topic: sample.topic,
      payload: sample.payload,
      retained: false,
      at: now,
    }
    const sEvent = scriptEvent(event)
    const values = new Map(this.values)
    for (const [name, payload] of Object.entries(sample.topics ?? {})) {
      if (String(payload) === '') values.delete(name)
      else values.set(name, { payload: String(payload), at: now, retained: false })
    }
    const reads = (reaction.reads ?? []).filter((f): f is string => typeof f === 'string' && f.trim() !== '')
    const snapshot = readsSnapshot(values, reads)
    if (!snapshot.ok) return [{ step: 'pre', ok: false, error: `reads: ${snapshot.error}` }]
    const topics = scriptTopics(snapshot.topics)
    const seen = reads.length
      ? { topics: Object.fromEntries(Object.entries(snapshot.topics).map(([k, v]) => [k, cut(v.payload, 200)])) }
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
    let state = sample.state ?? {}
    const steps: TestStep[] = []
    let text = sample.payload
    if (reaction.pre?.trim()) {
      const out = await this.deps.runScript(reaction.pre, { event: sEvent, topics, state })
      if (!out.ok) return [...steps, { step: 'pre', ok: false, error: out.error, log: out.log, ...seen }]
      state = out.state
      const d = readDecision(out.value, sample.payload)
      if ('error' in d) {
        return [...steps, { step: 'pre', ok: false, error: d.error, log: out.log, result: out.value, ...seen }]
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
      if (d.send !== undefined) return [...steps, delivered(d.send)]
      if (d.skip) return steps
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
      if (!out.ok) return [...steps, { step: 'post', ok: false, error: out.error, log: out.log, ...first }]
      state = out.state
      const d = readDecision(out.value, answer)
      if ('error' in d) {
        return [...steps, { step: 'post', ok: false, error: d.error, log: out.log, result: out.value, ...first }]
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
      return steps
    }
    steps.push(delivered(answer))
    return steps
  }
}
