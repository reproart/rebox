import code from './office.worker?worker-source'
import { WorkerPool } from './pool'

/** Two at a time: each may hold a large document in memory */
const pool = new WorkerPool(code, { max: 2 })
const OFFICE_TIMEOUT_MS = 10 * 60_000

/** The text of a Word, Excel, PowerPoint or OpenDocument file */
export const officeText = (file: string) => pool.run<string>(file, { timeoutMs: OFFICE_TIMEOUT_MS })
