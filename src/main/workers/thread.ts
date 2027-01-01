import { parentPort, receiveMessageOnPort } from 'node:worker_threads'
import type { CallAnswer, JobAnswer, JobMessage } from './pool'

/** Asks the main process for something and sleeps until it has answered; an error there is thrown here */
export type Call = (name: string, ...args: unknown[]) => unknown

/** The thread's side of pool.ts: one job at a time */
export function serve(handle: (data: never, call: Call) => unknown) {
  parentPort?.on('message', async ({ data, port, flag }: JobMessage) => {
    const call: Call = (name, ...args) => {
      if (!port || !flag) throw new Error('This job may not call the app')
      const cell = new Int32Array(flag)
      Atomics.store(cell, 0, 0)
      port.postMessage([name, args])
      Atomics.wait(cell, 0, 0)
      const answer = receiveMessageOnPort(port)?.message as CallAnswer | undefined
      if (!answer) throw new Error('The app gave no answer')
      if ('error' in answer) throw new Error(answer.error)
      return answer.value
    }
    let answer: JobAnswer
    try {
      answer = { ok: true, result: await handle(data as never, call) }
    } catch (e) {
      answer = { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    try {
      parentPort?.postMessage(answer)
    } catch (e) {
      // a result that cannot be passed on
      parentPort?.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  })
}
