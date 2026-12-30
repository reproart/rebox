import {
  DELIVERY_MAX_CHARS,
  Gate,
  type IncomingEvent,
  modelMessage,
  type Publish,
  publishAllowed,
  QUEUE_MAX,
  type Reaction,
  type ReactionInput,
  type ReactionModelResult,
  type ReactionModelRun,
  type ReactionRun,
  readDecision,
  topicMatches,
} from '../../shared/reactions'
import type { ScriptInput, ScriptOutcome } from './sandbox'
import { scriptEvent } from './sandbox'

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
  log(message: string, err?: unknown): void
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
}

const cut = (text: string, n = 300) => (text.length > n ? `${text.slice(0, n - 1)}…` : text)

export class ReactionEngine {
  private gate = new Gate()
  private queues = new Map<string, IncomingEvent[]>()
  private running = new Set<string>()
  /** reactions whose last run failed: the failure is said once, not for every event */
  private failing = new Set<string>()

  constructor(private deps: EngineDeps) {}

  /** An event from a source: every enabled reaction whose topic matches gets it (after the gate) */
  onEvent(event: IncomingEvent) {
    for (const reaction of this.deps.reactions()) {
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
      queue.push(event)
      this.queues.set(reaction.id, queue)
      void this.drain(reaction.id)
    }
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
        const event = this.queues.get(id)?.shift()
        if (!event) break
        // the reaction as it is now: it may have been changed, paused or deleted while the event waited
        const reaction = this.deps.reactions().find((r) => r.id === id)
        if (!reaction?.enabled) continue
        try {
          await this.run(reaction, event)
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

  private async run(reaction: Reaction, event: IncomingEvent) {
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
      const out = await this.deps.runScript(reaction.pre, { event: sEvent, state })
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
      const out = await this.deps.runScript(reaction.post, { event: sEvent, state, answer })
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
   * for its answer (by default, what the pre script gave).
   */
  async test(
    reaction: Pick<ReactionInput, 'pre' | 'prompt' | 'post' | 'topic'>,
    sample: { topic: string; payload: string; state?: Record<string, unknown>; answer?: string }
  ): Promise<TestStep[]> {
    const event: IncomingEvent = {
      source: 'mqtt',
      topic: sample.topic,
      payload: sample.payload,
      retained: false,
      at: this.deps.now(),
    }
    const sEvent = scriptEvent(event)
    let state = sample.state ?? {}
    const steps: TestStep[] = []
    let text = sample.payload
    if (reaction.pre?.trim()) {
      const out = await this.deps.runScript(reaction.pre, { event: sEvent, state })
      if (!out.ok) return [...steps, { step: 'pre', ok: false, error: out.error, log: out.log }]
      state = out.state
      const d = readDecision(out.value, sample.payload)
      if ('error' in d) return [...steps, { step: 'pre', ok: false, error: d.error, log: out.log, result: out.value }]
      steps.push({ step: 'pre', ok: true, result: out.value, log: out.log, state, publish: d.publish })
      if (d.send !== undefined) return [...steps, { step: 'deliver', ok: true, result: d.send }]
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
      const out = await this.deps.runScript(reaction.post, { event: sEvent, state, answer })
      if (!out.ok) return [...steps, { step: 'post', ok: false, error: out.error, log: out.log }]
      state = out.state
      const d = readDecision(out.value, answer)
      if ('error' in d) return [...steps, { step: 'post', ok: false, error: d.error, log: out.log, result: out.value }]
      steps.push({ step: 'post', ok: true, result: out.value, log: out.log, state, publish: d.publish })
      const final = d.send ?? (d.skip ? undefined : d.text)
      if (final !== undefined) steps.push({ step: 'deliver', ok: true, result: final })
      return steps
    }
    steps.push({ step: 'deliver', ok: true, result: answer })
    return steps
  }
}
