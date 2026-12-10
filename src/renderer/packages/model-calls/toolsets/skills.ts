import { buildScriptInput, findScript, findSkill, type Skill, scriptSignature, skillsListText } from '@shared/skills'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'

/**
 * The skills of a copilot (see shared/skills.ts), offered the way a library is: the request holds the list, and
 * the model loads the text of the one a task needs. A skill it loaded stays in the chat's later turns (its text
 * is short, see CONDENSED_RESULT_TOOLS), and it may load another when the work moves on.
 *
 * A skill with scripts shows them when it is loaded, and the model runs one with `run_skill_script`: the script
 * runs in the app's sandbox (no files, no network), reads the arguments as `input` and gives its result back.
 */

export const LOAD_SKILL_TOOL = 'load_skill'
export const RUN_SKILL_SCRIPT_TOOL = 'run_skill_script'

export type SkillScriptRunner = (code: string, inputJson: string) => Promise<{ result?: string; error?: string }>

function scriptsText(skill: Skill): string {
  if (!skill.scripts?.length) return ''
  const lines = skill.scripts.map((s) => {
    const args = (s.args ?? []).map(
      (a) => `    - ${a.name} (${a.type}${a.required ? ', required' : ''})${a.description ? `: ${a.description}` : ''}`
    )
    return [`- ${scriptSignature(s)}${s.description ? `: ${s.description}` : ''}`, ...args].join('\n')
  })
  return `\n\n## Scripts of this skill\nRun one with ${RUN_SKILL_SCRIPT_TOOL} (skill: "${skill.name}") instead of doing its work by hand: it gives the same result every time. It runs in an isolated sandbox with no files and no network, and sees only the arguments you pass.\n${lines.join('\n')}`
}

/** null when there are no skills */
export function getSkillsToolSet(
  skills: Skill[],
  runner?: SkillScriptRunner
): { description: string; tools: ToolSet } | null {
  if (skills.length === 0) return null
  const names = skills.map((s) => s.name)
  const withScripts = runner ? skills.filter((s) => s.scripts?.length) : []
  const description = `

## Skills
You have these skills: instructions for particular kinds of work.
${skillsListText(runner ? skills : skills.map((s) => ({ ...s, scripts: undefined })))}
When the task fits one, load it with ${LOAD_SKILL_TOOL} before you start and follow it; load another if the work moves on to a different kind. Load only the skills the task needs.`

  const tools = {
    [LOAD_SKILL_TOOL]: tool({
      description: 'Load the full instructions of one of your skills.',
      inputSchema: z.object({
        name: z.enum(names as [string, ...string[]]).describe('The skill to load, by its name in the list'),
      }),
      execute: ({ name }: { name: string }) => {
        const skill = findSkill(skills, name)
        if (!skill) return `No such skill. Available: ${names.join(', ')}.`
        return `# Skill: ${skill.name}\n\n${skill.content}${runner ? scriptsText(skill) : ''}`
      },
    }),
  }

  if (!runner || withScripts.length === 0) return { description, tools }

  return {
    description,
    tools: {
      ...tools,
      [RUN_SKILL_SCRIPT_TOOL]: tool({
        description:
          'Run a script of one of your skills (load the skill first to see its scripts and arguments). It runs in an isolated sandbox: no files, no network, 5 seconds. Returns its output and result.',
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
          const res = await runner(target.code, JSON.stringify(built.input))
          return res.error ? { error: res.error } : { result: res.result }
        },
      }),
    },
  }
}
