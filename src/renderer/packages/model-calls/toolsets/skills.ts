import {
  buildScriptInput,
  findScript,
  findSkill,
  isSystemScript,
  type Skill,
  type SkillScript,
  scriptCommandInput,
  scriptSignature,
  skillsListText,
} from '@shared/skills'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'

/**
 * The skills of a copilot (see shared/skills.ts), offered the way a library is: the request holds the list, and
 * the model loads the text of the one a task needs. A skill it loaded stays in the chat's later turns (its text
 * is short, see shared/context/tool-history.ts), and it may load another when the work moves on.
 *
 * A skill with scripts shows them when it is loaded, and the model runs one with `run_skill_script`: the script
 * runs in the app's sandbox (no files, no network), reads the arguments as `input` and gives its result back.
 */

export const LOAD_SKILL_TOOL = 'load_skill'
export const RUN_SKILL_SCRIPT_TOOL = 'run_skill_script'

export type SkillScriptRunner = (code: string, inputJson: string) => Promise<{ result?: string; error?: string }>

/** A system script of a skill, to be run on the user's computer after the user has said yes (the app asks) */
export type SystemScriptRunner = (run: {
  copilot?: string
  skill: string
  script: string
  runtime: NonNullable<SkillScript['runtime']>
  code: string
  argv: string[]
  stdin: string
  workdir: 'temp' | 'folder'
}) => Promise<{ result?: string; error?: string }>

export interface ScriptRunners {
  /** the isolated sandbox; without it no sandbox script is offered */
  sandbox?: SkillScriptRunner
  /** the user's computer; without it no system script is offered (the web version, a message from Telegram) */
  system?: SystemScriptRunner
}

function scriptsText(skill: Skill): string {
  if (!skill.scripts?.length) return ''
  const lines = skill.scripts.map((s) => {
    const args = (s.args ?? []).map(
      (a) => `    - ${a.name} (${a.type}${a.required ? ', required' : ''})${a.description ? `: ${a.description}` : ''}`
    )
    return [`- ${scriptSignature(s)}${s.description ? `: ${s.description}` : ''}`, ...args].join('\n')
  })
  const system = skill.scripts.some(isSystemScript)
  const where = system
    ? `A script not marked otherwise runs in an isolated sandbox with no files and no network. A script marked "runs on the user's computer" starts a real program with the user's rights: the user is shown it and asked first, and may refuse; if they do, do not run it again, and say what you could not do. Prefer a sandbox script when it can do the job.`
    : 'It runs in an isolated sandbox with no files and no network, and sees only the arguments you pass.'
  return `\n\n## Scripts of this skill\nRun one with ${RUN_SKILL_SCRIPT_TOOL} (skill: "${skill.name}") instead of doing its work by hand: it gives the same result every time. ${where}\n${lines.join('\n')}`
}

/** The skills as the model gets them: only the scripts this place can run (no system scripts in the web version) */
function offered(skills: Skill[], runners: ScriptRunners): Skill[] {
  return skills.map((skill) => {
    const scripts = (skill.scripts ?? []).filter((sc) => (isSystemScript(sc) ? !!runners.system : !!runners.sandbox))
    const { scripts: _all, ...rest } = skill
    return scripts.length > 0 ? { ...rest, scripts } : rest
  })
}

/** null when there are no skills. `source`: the copilot the skills are from, named when the user is asked about a script */
export function getSkillsToolSet(
  allSkills: Skill[],
  runners: ScriptRunners = {},
  source?: string
): { description: string; tools: ToolSet } | null {
  if (allSkills.length === 0) return null
  const skills = offered(allSkills, runners)
  const names = skills.map((s) => s.name)
  const withScripts = skills.filter((s) => s.scripts?.length)
  const description = `

## Skills
You have these skills: instructions for particular kinds of work.
${skillsListText(skills)}
When the task fits one, load it with ${LOAD_SKILL_TOOL} before you start and follow it; load another if the work moves on to a different kind. Load only the skills the task needs.`

  const tools: ToolSet = {
    [LOAD_SKILL_TOOL]: tool({
      description: 'Load the full instructions of one of your skills.',
      inputSchema: z.object({
        name: z.enum(names as [string, ...string[]]).describe('The skill to load, by its name in the list'),
      }),
      execute: ({ name }: { name: string }) => {
        const skill = findSkill(skills, name)
        if (!skill) return `No such skill. Available: ${names.join(', ')}.`
        return `# Skill: ${skill.name}\n\n${skill.content}${scriptsText(skill)}`
      },
    }),
  }

  if (withScripts.length === 0) return { description, tools }

  const hasSystem = withScripts.some((s) => s.scripts?.some(isSystemScript))
  tools[RUN_SKILL_SCRIPT_TOOL] = tool({
    description: `Run a script of one of your skills (load the skill first to see its scripts and arguments). A script without a mark runs in an isolated sandbox: no files, no network, 5 seconds.${hasSystem ? " A script marked as running on the user's computer starts a real program: the user is asked first and may refuse." : ''} Returns its output and result.`,
    inputSchema: z.object({
      skill: z
        .enum(withScripts.map((s) => s.name) as [string, ...string[]])
        .describe('The skill the script belongs to'),
      script: z.string().describe('The name of the script, as the skill lists it'),
      args: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('The arguments the script declares, by name; numbers as numbers, structured data as JSON'),
    }),
    execute: async ({ skill, script, args }: { skill: string; script: string; args?: Record<string, unknown> }) => {
      const found = findSkill(withScripts, skill)
      const target = found ? findScript(found, script) : undefined
      if (!found || !target) {
        return {
          error: `No such script. Scripts of "${found?.name ?? skill}": ${(found?.scripts ?? []).map(scriptSignature).join('; ') || 'none'}.`,
        }
      }
      const built = buildScriptInput(target, args)
      if ('error' in built) return { error: built.error }
      let res: { result?: string; error?: string } | undefined
      if (target.runtime && runners.system) {
        const { argv, stdin } = scriptCommandInput(target, built.input)
        res = await runners.system({
          copilot: source,
          skill: found.name,
          script: target.name,
          runtime: target.runtime,
          code: target.code,
          argv,
          stdin,
          workdir: target.workdir ?? 'temp',
        })
      } else if (!target.runtime && runners.sandbox) {
        res = await runners.sandbox(target.code, JSON.stringify(built.input))
      }
      if (!res) return { error: 'This script cannot be run here.' }
      return res.error ? { error: res.error } : { result: res.result }
    },
  })
  return { description, tools }
}
