import { WorkerPool } from './pool'
import code from './script.worker?worker-source'

/** Scripts of the model, of skills and of reactions. A script that loops holds one thread until its time is over. */
export const scriptPool = new WorkerPool(code, { max: 4 })

/** QuickJS stops a script by itself when its time is over; if that does not work, the thread is ended after this */
export const SCRIPT_GRACE_MS = 5_000
