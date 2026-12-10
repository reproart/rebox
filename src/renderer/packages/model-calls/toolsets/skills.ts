import { findSkill, type Skill, skillsListText } from '@shared/skills'
import { tool } from 'ai'
import { z } from 'zod'

/**
 * The skills of a copilot (see shared/skills.ts), offered the way a library is: the request holds the list, and
 * the model loads the text of the one a task needs. A skill it loaded stays in the chat's later turns (its text
 * is short, see CONDENSED_RESULT_TOOLS), and it may load another when the work moves on.
 */

export const LOAD_SKILL_TOOL = 'load_skill'

/** null when there are no skills */
export function getSkillsToolSet(skills: Skill[]) {
  if (skills.length === 0) return null
  const names = skills.map((s) => s.name)
  const description = `

## Skills
You have these skills: instructions for particular kinds of work.
${skillsListText(skills)}
When the task fits one, load it with ${LOAD_SKILL_TOOL} before you start and follow it; load another if the work moves on to a different kind. Load only the skills the task needs.`

  return {
    description,
    tools: {
      [LOAD_SKILL_TOOL]: tool({
        description: 'Load the full instructions of one of your skills.',
        inputSchema: z.object({
          name: z.enum(names as [string, ...string[]]).describe('The skill to load, by its name in the list'),
        }),
        execute: ({ name }: { name: string }) => {
          const skill = findSkill(skills, name)
          return skill ? `# Skill: ${skill.name}\n\n${skill.content}` : `No such skill. Available: ${names.join(', ')}.`
        },
      }),
    },
  }
}
