// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: () => undefined }, protocol: {} }))

const { ARTIFACT_CSP, artifactResponse, dropArtifact, putArtifact } = await import('./artifact-protocol')

const id = (n: number) => `artifact-id-${String(n).padStart(3, '0')}`

describe('artifacts served from the app scheme', () => {
  it('puts a page and serves it with its own policy', async () => {
    const url = putArtifact(id(1), '<h1>Hi</h1><script>1</script>')
    expect(url).toMatch(/^rebox-artifact:\/\/view\/artifact-id-001\?v=\d+$/)
    const res = artifactResponse(url as string)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('content-security-policy')).toBe(ARTIFACT_CSP)
    expect(await res.text()).toBe('<h1>Hi</h1><script>1</script>')
  })

  it('keeps the page in a sandbox with no same-origin and no top navigation', () => {
    expect(ARTIFACT_CSP).toContain('sandbox allow-scripts allow-forms')
    expect(ARTIFACT_CSP).not.toContain('allow-same-origin')
    expect(ARTIFACT_CSP).not.toContain('allow-top-navigation')
    expect(ARTIFACT_CSP).not.toContain('allow-popups')
  })

  it('a new put under the same id replaces the page', async () => {
    putArtifact(id(2), 'one')
    const url = putArtifact(id(2), 'two') as string
    expect(await artifactResponse(url).text()).toBe('two')
  })

  it('answers 404 for an unknown id, another host or scheme, and a dropped page', () => {
    expect(artifactResponse('rebox-artifact://view/artifact-id-999').status).toBe(404)
    expect(artifactResponse('rebox-artifact://other/artifact-id-001').status).toBe(404)
    expect(artifactResponse('https://view/artifact-id-001').status).toBe(404)
    expect(artifactResponse('not an address').status).toBe(404)
    const url = putArtifact(id(3), 'x') as string
    dropArtifact(id(3))
    expect(artifactResponse(url).status).toBe(404)
  })

  it('refuses a bad id and content that is too large', () => {
    expect(putArtifact('../etc', 'x')).toMatchObject({ error: expect.any(String) })
    expect(putArtifact(id(4), 42)).toMatchObject({ error: expect.any(String) })
    expect(putArtifact(id(5), 'x'.repeat(5 * 1024 * 1024 + 1))).toMatchObject({
      error: expect.stringMatching(/too large/),
    })
  })

  it('keeps only the newest twenty pages', () => {
    for (let n = 100; n < 125; n++) putArtifact(id(n), `page ${n}`)
    expect(artifactResponse(`rebox-artifact://view/${id(100)}`).status).toBe(404)
    expect(artifactResponse(`rebox-artifact://view/${id(124)}`).status).toBe(200)
  })
})
