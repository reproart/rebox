import {
  checkTopicFilter,
  MQTT_PUBLISH_MAX_CHARS,
  MQTT_PUBLISH_PER_MINUTE,
  type MqttSettings,
  PUBLISH_LOG_MAX,
  type PublishLogEntry,
  type PublishSource,
  publishLevel,
  type SeenMessage,
  topicMatches,
} from '../../shared/reactions'

/**
 * The model's own MQTT tools, in the main process: mqtt_publish (to the topics the user allowed; the second list only
 * once the user confirmed it in a watched chat) and mqtt_read (the last message seen on a topic, or a short
 * subscription for one not listened to). Also the journal of what Rebox published, reactions included.
 */

export interface MqttToolsDeps {
  connected(): boolean
  settings(): Pick<MqttSettings, 'publishAllowed' | 'publishConfirm'>
  publish(topic: string, payload: string, retain: boolean): Promise<void>
  /** the filters the connection listens to for the reactions */
  subscribedFilters(): string[]
  subscribe(filter: string): Promise<void>
  unsubscribe(filter: string): Promise<void>
  onLog(entries: PublishLogEntry[]): void
  now(): number
  sleep(ms: number): Promise<void>
}

export interface PublishRequest {
  topic: string
  payload: unknown
  retain?: boolean
  source: PublishSource
  /** the chat id, or the reaction's name: the rate limit is per it */
  from?: string
  /** the user has confirmed this publish in the chat (topics of the second list) */
  confirmed?: boolean
}

export type PublishResult =
  | { ok: true; topic: string }
  | { ok: false; error: string; needsConfirm?: { topic: string; payload: string; retain: boolean } }

export const READ_WAIT_MS = 2_000
const READ_MAX = 50
const SEEN_MAX = 2_000

const asText = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

export class MqttTools {
  private log: PublishLogEntry[] = []
  private recent = new Map<string, number[]>()
  private seen = new Map<string, SeenMessage>()
  private temp = new Set<string>()
  private listeners = new Set<(m: SeenMessage) => void>()

  constructor(private deps: MqttToolsDeps) {}

  /** Every message the connection gets passes here (retained ones too: they are the current state) */
  onMessage(m: SeenMessage) {
    if (this.seen.size >= SEEN_MAX && !this.seen.has(m.topic)) {
      const oldest = this.seen.keys().next().value
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    this.seen.delete(m.topic)
    this.seen.set(m.topic, m)
    for (const l of this.listeners) l(m)
  }

  /** Whether a topic is only here for mqtt_read (its messages are not events for the reactions) */
  isTemporary(topic: string): boolean {
    return (
      [...this.temp].some((f) => topicMatches(f, topic)) &&
      !this.deps.subscribedFilters().some((f) => topicMatches(f, topic))
    )
  }

  journal(): PublishLogEntry[] {
    return this.log
  }

  record(entry: Omit<PublishLogEntry, 'at'>) {
    this.log = [{ at: this.deps.now(), ...entry, payload: entry.payload.slice(0, 200) }, ...this.log].slice(
      0,
      PUBLISH_LOG_MAX
    )
    this.deps.onLog(this.log)
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const payload = asText(req.payload)
    const fail = (error: string): PublishResult => {
      this.record({ source: req.source, from: req.from, topic: String(req.topic ?? ''), payload, ok: false, error })
      return { ok: false, error }
    }
    if (payload.length > MQTT_PUBLISH_MAX_CHARS)
      return { ok: false, error: `The message is longer than ${MQTT_PUBLISH_MAX_CHARS} characters.` }
    const level = publishLevel(String(req.topic ?? ''), this.deps.settings())
    if (!level.ok) return { ok: false, error: level.error }
    if (level.level === 'confirm' && !req.confirmed) {
      if (req.source !== 'chat') {
        return {
          ok: false,
          error: `${level.topic} needs the user's confirmation, which only a chat on the computer can give (not ${req.source === 'reaction' ? 'a reaction' : req.source === 'task' ? 'a task' : req.source === 'telegram' ? 'Telegram' : 'the API'}).`,
        }
      }
      return {
        ok: false,
        error: 'The user has to confirm this.',
        needsConfirm: { topic: level.topic, payload, retain: req.retain === true },
      }
    }
    if (!this.deps.connected()) return fail('Not connected to the MQTT broker (Tasks → On events → MQTT connection).')
    const key = `${req.source}\u0000${req.from ?? ''}`
    const now = this.deps.now()
    const times = (this.recent.get(key) ?? []).filter((at) => now - at < 60_000)
    if (times.length >= MQTT_PUBLISH_PER_MINUTE) {
      this.recent.set(key, times)
      return fail(`At most ${MQTT_PUBLISH_PER_MINUTE} messages a minute from one chat. Wait a little.`)
    }
    times.push(now)
    this.recent.set(key, times)
    try {
      await this.deps.publish(level.topic, payload, req.retain === true)
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
    this.record({ source: req.source, from: req.from, topic: level.topic, payload, ok: true })
    return { ok: true, topic: level.topic }
  }

  /**
   * The last message on a topic (or on every topic a filter covers). A topic the connection listens to answers from
   * what was seen since connecting; another one is subscribed to for a moment, which brings its retained message
   * (its current state) if the broker keeps one, and whatever comes meanwhile.
   */
  async read(
    raw: string,
    max = READ_MAX
  ): Promise<{ ok: true; messages: SeenMessage[]; note?: string } | { ok: false; error: string }> {
    const checked = checkTopicFilter(raw)
    if (!checked.ok) return checked
    const filter = checked.topic
    if (!this.deps.connected())
      return { ok: false, error: 'Not connected to the MQTT broker (Tasks → On events → MQTT connection).' }
    const matching = () => [...this.seen.values()].filter((m) => topicMatches(filter, m.topic)).slice(-max)
    const exactTopic = !/[+#]/.test(filter)
    // listened to already: one topic under a reaction's filter, or the same filter (or everything)
    const covered = this.deps
      .subscribedFilters()
      .some((f) => f === filter || f === '#' || (exactTopic && topicMatches(f, filter)))
    if (!covered) {
      const exact = exactTopic
      let resolve: (() => void) | undefined
      const arrived = new Promise<void>((r) => {
        resolve = r
      })
      const listener = (m: SeenMessage) => {
        if (exact && m.topic === filter) resolve?.()
      }
      this.listeners.add(listener)
      this.temp.add(filter)
      try {
        await this.deps.subscribe(filter)
        // one topic: until its message comes; a filter: the whole wait, to collect what the broker keeps
        await Promise.race([exact ? arrived : new Promise<void>(() => undefined), this.deps.sleep(READ_WAIT_MS)])
      } catch (err) {
        return {
          ok: false,
          error: `The broker did not let Rebox subscribe to ${filter}: ${err instanceof Error ? err.message : String(err)}`,
        }
      } finally {
        this.listeners.delete(listener)
        this.temp.delete(filter)
        if (!this.deps.subscribedFilters().includes(filter)) await this.deps.unsubscribe(filter).catch(() => undefined)
      }
    }
    const messages = matching()
    if (messages.length === 0) {
      return {
        ok: true,
        messages,
        note: covered
          ? 'Nothing came on this topic since Rebox connected.'
          : `Nothing came within ${READ_WAIT_MS / 1000} s and the broker keeps no message for it (devices send state with retain, or on a schedule).`,
      }
    }
    return { ok: true, messages }
  }
}
