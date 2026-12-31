import {
  type MqttStatus,
  POST_SCRIPT_HELP,
  PRE_SCRIPT_HELP,
  REACTIONS_MAX,
  type Reaction,
  type ReactionInput,
  type ReactionRun,
  reactionInputError,
} from '@shared/reactions'
import { tool } from 'ai'
import { z } from 'zod'
import type { TestSample } from '@/hooks/useReactions'

/**
 * Reactions to events for the model (Core): look at them, try scripts on a sample message, and make one when the user
 * asks for something that should happen when a message comes ("when the kitchen is above 28 degrees, tell me").
 * Making or changing one needs the user's yes (a dialog with the scripts and the prompt) unless the autopilot is on;
 * on the autopilot it sends nothing to Telegram or MQTT. The model may have only a few at a time, and never makes
 * them from a message that came from a task, a reaction, Telegram or the API.
 */

export const REACTION_LIST_TOOL = 'reaction_list'
export const REACTION_TEST_TOOL = 'reaction_test'
export const REACTION_CREATE_TOOL = 'reaction_create'
export const REACTION_UPDATE_TOOL = 'reaction_update'
export const REACTION_TOOLS = [REACTION_LIST_TOOL, REACTION_TEST_TOOL, REACTION_CREATE_TOOL, REACTION_UPDATE_TOOL]

/** How many reactions the model may have made at a time */
export const MODEL_REACTIONS_MAX = 10
/** On the autopilot the model may make this many in an hour */
export const AUTOPILOT_REACTIONS_PER_HOUR = 3

export const REACTIONS_INSTRUCTION = `

## Reactions to events
When the user wants something done when a message comes (an MQTT sensor, a device, a server: "when…, tell me", "if the door opens at night, …"), make a reaction with ${REACTION_CREATE_TOOL}: a topic, a pre script that filters and shapes the message, a prompt only when the message must be understood or explained, a post script when the answer decides what goes out. Prefer scripts to the model: they are exact and free. When the decision depends on other topics too (a mode, a setpoint, another sensor), list them in reads and decide in the pre script from topics, with no prompt: an if/then/else that gives the same result every time. Keep the trigger topic narrow: Rebox never publishes to a topic that starts a reaction. Try the scripts with ${REACTION_TEST_TOOL} on a realistic message first (it uses the current values of the topics read; check what it says would be refused), and look at ${REACTION_LIST_TOOL} so as not to repeat one; when the user asks why a reaction did or did not work, its runs are there too. The user is asked to confirm.`

export interface ReactionsAccess {
  list: () => Promise<Reaction[]>
  status: () => Promise<MqttStatus & { publishAllowed: string[] }>
  test: (
    draft: Pick<ReactionInput, 'topic' | 'reads' | 'pre' | 'prompt' | 'post' | 'delivery'>,
    sample: TestSample
  ) => Promise<unknown[]>
  save: (input: ReactionInput, id?: string) => Promise<{ ok: true; reaction: Reaction } | { ok: false; error: string }>
  setEnabled: (id: string, enabled: boolean) => Promise<void>
  remove: (id: string) => Promise<boolean>
  /** asks the user (a dialog with the whole reaction); resolves true at once on the autopilot */
  confirm: (what: 'create' | 'change', input: ReactionInput, signal?: AbortSignal) => Promise<boolean>
  autopilot: () => boolean
  madeLastHour: () => number
  noteMade: () => void
}

/** A run as the model reads it: with the time, which "why did it not work at night" is about */
const runForModel = (r: ReactionRun) => ({
  time: new Date(r.at).toISOString(),
  status: r.status,
  ...(r.count ? { times: r.count, since: new Date(r.since ?? r.at).toISOString() } : {}),
  ...(r.topic ? { topic: r.topic } : {}),
  ...(r.payload !== undefined ? { message: r.payload } : {}),
  ...(r.detail ? { detail: r.detail } : {}),
})

const steps = (r: Pick<Reaction, 'pre' | 'prompt' | 'post'>) =>
  [r.pre ? 'pre script' : '', r.prompt ? 'model' : '', r.post ? 'post script' : ''].filter(Boolean).join(' → ')

const fields = {
  name: z.string().describe('A short name'),
  topic: z.string().describe('MQTT topic filter: + one level, # everything below (last level only)'),
  reads: z
    .array(z.string())
    .max(10)
    .optional()
    .describe(
      'Other topics (filters) whose last messages the scripts get as topics[...]; their retained values are there from the start; they never start the reaction'
    ),
  pre: z.string().optional().describe('JavaScript run first (see the description)'),
  prompt: z
    .string()
    .optional()
    .describe('What the model does with the event, complete on its own, with the answer language; omit for no model'),
  post: z.string().optional().describe('JavaScript run on the answer (see the description)'),
  telegram: z.boolean().optional().describe("Send the result to the user's Telegram"),
  notify: z.boolean().optional().describe('Show the result as a notification of the system'),
  mqtt_topic: z.string().optional().describe('Publish the result to this MQTT topic (must be allowed by the user)'),
  cooldown: z.number().int().min(0).max(86400).optional().describe('At least this many seconds between two runs'),
  only_changes: z.boolean().optional().describe('Skip a message equal to the previous one on the same topic'),
}

interface CreateArgs {
  name: string
  topic: string
  reads?: string[]
  pre?: string
  prompt?: string
  post?: string
  telegram?: boolean
  notify?: boolean
  mqtt_topic?: string
  cooldown?: number
  only_changes?: boolean
}

const toInput = (a: CreateArgs): ReactionInput => ({
  name: a.name,
  topic: a.topic,
  ...(a.reads?.length ? { reads: a.reads } : {}),
  pre: a.pre,
  prompt: a.prompt,
  post: a.post,
  delivery: { telegram: a.telegram === true, notify: a.notify === true, mqttTopic: a.mqtt_topic },
  cooldown: a.cooldown,
  onlyChanges: a.only_changes === true,
  createdBy: 'model',
})

/** A syntax error in a script is found before the reaction exists (a runtime error needs a real message) */
async function syntaxError(access: ReactionsAccess, input: ReactionInput): Promise<string | null> {
  for (const key of ['pre', 'post'] as const) {
    const code = input[key]
    if (!code?.trim()) continue
    const steps = (await access.test(
      { topic: input.topic, [key]: code },
      { topic: input.topic.replace(/#$/, 'x').replace(/\+/g, 'x'), payload: '{}', answer: '' }
    )) as { ok: boolean; error?: string }[]
    const broken = steps.find((s) => !s.ok && /SyntaxError/.test(s.error ?? ''))
    if (broken) return `The ${key} script does not parse: ${broken.error}`
  }
  return null
}

export function getReactionsToolSet(access: ReactionsAccess) {
  return {
    description: REACTIONS_INSTRUCTION,
    tools: {
      [REACTION_LIST_TOOL]: tool({
        description:
          "List the user's reactions to events (topic, steps, where the result goes, the last run) and the MQTT connection: whether it is up and which topics may be published to. With runs_of: the journal of one reaction, its last runs (what came, what was done or refused, when).",
        inputSchema: z.object({
          runs_of: z.string().optional().describe('The id of a reaction whose journal is wanted'),
        }),
        execute: async ({ runs_of }: { runs_of?: string }) => {
          const [list, status] = await Promise.all([access.list(), access.status()])
          if (runs_of) {
            const found = list.find((r) => r.id === runs_of)
            if (!found) return { error: `No reaction with id ${runs_of}.` }
            return { name: found.name, enabled: found.enabled, runs: (found.runs ?? []).map(runForModel) }
          }
          return {
            mqtt: { state: status.state, publishAllowed: status.publishAllowed },
            reactions: list.map((r) => ({
              id: r.id,
              name: r.name,
              topic: r.topic,
              ...(r.reads?.length ? { reads: r.reads } : {}),
              steps: steps(r),
              enabled: r.enabled,
              madeBy: r.createdBy === 'model' ? 'model' : 'user',
              delivery: r.delivery,
              ...(r.lastRun ? { lastRun: runForModel(r.lastRun) } : {}),
            })),
          }
        },
      }),
      [REACTION_TEST_TOOL]: tool({
        description: `Run a reaction's scripts on a sample message, without the model, without sending or publishing anything and without keeping the state; shows what each step gives, the topics the scripts got, and what would be refused (a topic not allowed, or one that starts a reaction). Pass the scripts (a draft), or the id of an existing reaction. The topics read are their current values, taken from the broker; topics overrides some (an empty text: no value). given names those that were not real, note says when some could not be read. For a hysteresis or a counter give state and a series of messages (more).\n\n${PRE_SCRIPT_HELP}\n\n${POST_SCRIPT_HELP}`,
        inputSchema: z.object({
          id: z.string().optional().describe('An existing reaction to test (its scripts and current state)'),
          topic: z.string().optional().describe('The topic filter of the draft'),
          reads: z.array(z.string()).max(10).optional().describe('The topics the draft reads'),
          pre: z.string().optional(),
          prompt: z.string().optional(),
          post: z.string().optional(),
          message_topic: z.string().describe('The topic the sample message comes on'),
          payload: z.string().describe('The sample message, as the device sends it'),
          answer: z.string().optional().describe("Stands for the model's answer, for the post script"),
          topics: z
            .record(
              z.string(),
              z.union([
                z.string(),
                z.object({
                  payload: z.string(),
                  retained: z.boolean().optional(),
                  age_seconds: z.number().min(0).optional(),
                }),
              ])
            )
            .optional()
            .describe(
              'Values of topics read, over their current ones: { "home/mode": "auto" }, or with their age: { "home/temp": { "payload": "20", "retained": true, "age_seconds": 86400 } }'
            ),
          state: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('What state holds at the start; by default empty, or that of the existing reaction'),
          more: z
            .array(z.object({ topic: z.string().optional(), payload: z.string() }))
            .max(19)
            .optional()
            .describe('More messages after the first, each run with the state the one before left'),
          mqtt_topic: z.string().optional().describe('Where the draft publishes its result, to check it'),
        }),
        execute: async (a: {
          id?: string
          topic?: string
          pre?: string
          prompt?: string
          post?: string
          message_topic: string
          payload: string
          answer?: string
          reads?: string[]
          topics?: TestSample['topics']
          state?: Record<string, unknown>
          more?: { topic?: string; payload: string }[]
          mqtt_topic?: string
        }) => {
          let draft: Pick<ReactionInput, 'topic' | 'reads' | 'pre' | 'prompt' | 'post' | 'delivery'> = {
            topic: a.topic ?? a.message_topic,
            reads: a.reads,
            pre: a.pre,
            prompt: a.prompt,
            post: a.post,
            ...(a.mqtt_topic ? { delivery: { mqttTopic: a.mqtt_topic } } : {}),
          }
          if (a.id) {
            const found = (await access.list()).find((r) => r.id === a.id)
            if (!found) return { error: `No reaction with id ${a.id}.` }
            draft = {
              topic: found.topic,
              reads: a.reads ?? found.reads,
              delivery: a.mqtt_topic ? { mqttTopic: a.mqtt_topic } : found.delivery,
              pre: a.pre ?? found.pre,
              prompt: a.prompt ?? found.prompt,
              post: a.post ?? found.post,
            }
          }
          const result = await access.test(draft, {
            topic: a.message_topic,
            payload: a.payload,
            ...(a.answer !== undefined ? { answer: a.answer } : {}),
            ...(a.id ? { id: a.id } : {}),
            ...(a.topics ? { topics: a.topics } : {}),
            ...(a.state ? { state: a.state } : {}),
            ...(a.more?.length ? { more: a.more } : {}),
          })
          return { steps: result }
        },
      }),
      [REACTION_CREATE_TOOL]: tool({
        description: `Make a reaction to MQTT messages. The user confirms it first.\n\n${PRE_SCRIPT_HELP}\n\n${POST_SCRIPT_HELP}`,
        inputSchema: z.object(fields),
        execute: async (args: CreateArgs, options?: { abortSignal?: AbortSignal }) => {
          const list = await access.list()
          if (list.length >= REACTIONS_MAX) return { error: `There are already ${REACTIONS_MAX} reactions.` }
          if (list.filter((r) => r.createdBy === 'model').length >= MODEL_REACTIONS_MAX) {
            return {
              error: `You have already made ${MODEL_REACTIONS_MAX} reactions. Ask the user to remove some (Tasks → On events).`,
            }
          }
          const autopilot = access.autopilot()
          if (autopilot && access.madeLastHour() >= AUTOPILOT_REACTIONS_PER_HOUR) {
            return { error: `On the autopilot at most ${AUTOPILOT_REACTIONS_PER_HOUR} reactions an hour can be made.` }
          }
          let input = toInput(args)
          const problem = reactionInputError(input) ?? (await syntaxError(access, input))
          if (problem) return { error: problem }
          const note =
            autopilot && (input.delivery?.telegram || input.delivery?.mqttTopic)
              ? 'On the autopilot a reaction does not send to Telegram or MQTT: it shows a notification instead.'
              : undefined
          if (autopilot) input = { ...input, delivery: { telegram: false, notify: true } }
          if (!(await access.confirm('create', input, options?.abortSignal))) {
            return { error: 'The user did not allow this reaction. Do not retry it.' }
          }
          const saved = await access.save(input)
          if (!saved.ok) return { error: saved.error }
          access.noteMade()
          const status = await access.status()
          return {
            id: saved.reaction.id,
            name: saved.reaction.name,
            topic: saved.reaction.topic,
            steps: steps(saved.reaction),
            mqtt: status.state,
            ...(status.state !== 'connected'
              ? { warning: 'MQTT is not connected: the user sets the broker in Tasks → On events → MQTT connection.' }
              : {}),
            ...(note ? { note } : {}),
          }
        },
      }),
      [REACTION_UPDATE_TOOL]: tool({
        description:
          "Pause, resume, delete or change a reaction that you made yourself (never one of the user's). A change takes the same fields as reaction_create (all of them: what is left out is removed) and is confirmed by the user.",
        inputSchema: z.object({
          id: z.string(),
          action: z.enum(['pause', 'resume', 'delete', 'change']),
          ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])),
        }),
        execute: async (
          args: { id: string; action: 'pause' | 'resume' | 'delete' | 'change' } & Partial<CreateArgs>,
          options?: { abortSignal?: AbortSignal }
        ) => {
          const found = (await access.list()).find((r) => r.id === args.id)
          if (!found) return { error: `No reaction with id ${args.id}. Use ${REACTION_LIST_TOOL}.` }
          if (found.createdBy !== 'model') {
            return { error: "That reaction is the user's own: only they can change it (Tasks → On events)." }
          }
          if (args.action === 'delete') {
            await access.remove(found.id)
            return { id: found.id, deleted: true }
          }
          if (args.action === 'pause' || args.action === 'resume') {
            await access.setEnabled(found.id, args.action === 'resume')
            return { id: found.id, enabled: args.action === 'resume' }
          }
          let input = toInput({
            ...(args as CreateArgs),
            name: args.name ?? found.name,
            topic: args.topic ?? found.topic,
          })
          const problem = reactionInputError(input) ?? (await syntaxError(access, input))
          if (problem) return { error: problem }
          if (access.autopilot()) input = { ...input, delivery: { telegram: false, notify: true } }
          if (!(await access.confirm('change', input, options?.abortSignal))) {
            return { error: 'The user did not allow this change. Do not retry it.' }
          }
          const saved = await access.save(input, found.id)
          return saved.ok ? { id: found.id, changed: true, steps: steps(saved.reaction) } : { error: saved.error }
        },
      }),
    },
  }
}
