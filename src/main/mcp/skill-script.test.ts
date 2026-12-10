import { describe, expect, it } from 'vitest'
import { runSkillScript } from './skill-script'

const run = (code: string, input: unknown = {}) => runSkillScript(code, JSON.stringify(input))

describe('a skill script in the sandbox', () => {
  it('reads its arguments as `input` and gives the last expression back', async () => {
    const res = await run('input.items.map((x) => x * input.factor).reduce((a, b) => a + b, 0)', {
      items: [1, 2, 3],
      factor: 10,
    })
    expect(res).toEqual({ result: 'Result:\n60' })
  })

  it('can return from the top level, as models write it, and return structured data', async () => {
    const res = await run('const words = input.text.split(/\\s+/); return { words: words.length, first: words[0] }', {
      text: 'alpha beta gamma',
    })
    expect(res.error).toBeUndefined()
    expect(JSON.parse((res.result as string).replace(/^Result:\n/, ''))).toEqual({ words: 3, first: 'alpha' })
  })

  it('shows console.log output together with the result', async () => {
    const res = await run('console.log("checking", input.n); input.n * 2', { n: 21 })
    expect(res.result).toBe('Output:\nchecking 21\n\nResult:\n42')
  })

  it('has no files, no network, no system and no host objects', async () => {
    for (const probe of [
      'readFile("/etc/passwd")',
      'listDir("/")',
      'typeof fetch',
      'typeof XMLHttpRequest',
      'typeof require',
      'typeof process',
      'typeof WebSocket',
      'typeof window',
      'typeof globalThis.electronAPI',
    ]) {
      const res = await run(probe)
      const text = res.result ?? res.error ?? ''
      // either the call fails, or the thing is simply not there
      expect(text, probe).toMatch(/Error|undefined|not defined|no file access/)
      expect(text, probe).not.toMatch(/root:|function|object/)
    }
  })

  it('cannot write files either', async () => {
    const res = await run('writeFile("/tmp/rebox-skill-script-test.txt", "x")')
    expect(res.error ?? '').toMatch(/not defined|ReferenceError|TypeError/)
  })

  it('is stopped when it runs too long, and when it runs out of memory', async () => {
    const slow = await run('while (true) {}')
    expect(slow.error).toMatch(/longer than 5 s/)
    const big = await run('const a = []; while (true) a.push("x".repeat(1e6))')
    expect(big.error).toMatch(/out of memory|longer than/)
  }, 20_000)

  it('reports an error in the script as an error, with what it printed before', async () => {
    const res = await run('console.log("before"); throw new Error("bad input")')
    expect(res.error).toMatch(/before/)
    expect(res.error).toMatch(/bad input/)
  })

  it('refuses what is not a script or not JSON, and a script or input that is too big', async () => {
    expect(await runSkillScript(42, '{}')).toEqual({ error: 'Invalid script' })
    expect(await runSkillScript('1', 42)).toEqual({ error: 'Invalid input' })
    expect(await runSkillScript('1', 'not json')).toEqual({ error: 'The input is not JSON' })
    expect(await runSkillScript('x'.repeat(26_000), '{}')).toEqual({ error: 'Invalid script' })
    expect(await runSkillScript('1', JSON.stringify({ a: 'x'.repeat(600_000) }))).toEqual({ error: 'Invalid input' })
  })
})
