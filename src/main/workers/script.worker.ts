import { type FileScript, type ReactionScript, runFileScript, runReaction } from './script-engine'
import { serve } from './thread'

serve((job: FileScript | ReactionScript, call) => (job.kind === 'files' ? runFileScript(job, call) : runReaction(job)))
