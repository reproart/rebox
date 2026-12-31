import { KNOWLEDGE_BASE_MAX_FILE_SIZE } from '@shared/knowledge-base'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const create = vi.fn(async (p: { name: string }) => ({ id: 7, name: p.name }))
const uploadFile = vi.fn(async (_id: number, _file: { name: string }) => {})
vi.mock('@/platform', () => ({
  default: {
    getLocalFilePath: (f: File) => `/files/${f.name}`,
    getKnowledgeBaseController: () => ({ create, uploadFile }),
  },
}))

import { createBaseFromFiles, knowledgeBaseFileTypes, mimeTypeOf } from './knowledge-base-files'

beforeEach(() => vi.clearAllMocks())

describe('knowledgeBaseFileTypes', () => {
  it('offers the old formats only to a parser that reads them, and pictures only with a vision model', () => {
    expect(knowledgeBaseFileTypes('local', false).display).not.toContain('.doc')
    expect(knowledgeBaseFileTypes('mineru', false).display).toContain('.doc')
    expect(knowledgeBaseFileTypes('local', false).accept).not.toContain('image/')
    expect(knowledgeBaseFileTypes('local', true).accept).toContain('.png')
  })
})

describe('mimeTypeOf', () => {
  it('keeps what the system says and tells the rest by the extension', () => {
    expect(mimeTypeOf('a.pdf', 'application/x-thing')).toBe('application/x-thing')
    expect(mimeTypeOf('A.PDF', '')).toBe('application/pdf')
    expect(mimeTypeOf('a.docx', '')).toContain('wordprocessingml')
    expect(mimeTypeOf('a.doc', '')).toBe('application/msword')
    expect(mimeTypeOf('notes.markdown', '')).toBe('text/markdown')
    expect(mimeTypeOf('a.log', '')).toBe('text/plain')
  })
})

describe('createBaseFromFiles', () => {
  it('makes the base, adds what it can and names what it could not', async () => {
    uploadFile.mockImplementation(async (_id, file) => {
      if (file.name === 'bad.txt') throw new Error('no')
    })
    const huge = new File(['x'], 'huge.txt')
    Object.defineProperty(huge, 'size', { value: KNOWLEDGE_BASE_MAX_FILE_SIZE + 1 })
    const made = await createBaseFromFiles({
      name: 'Contracts',
      embeddingModel: 'local:x',
      files: [new File(['a'], 'good.txt'), new File(['a'], 'bad.txt'), huge],
    })
    expect(made).toEqual({ id: 7, name: 'Contracts', failed: ['bad.txt', 'huge.txt'] })
    expect(uploadFile).toHaveBeenCalledTimes(2)
    expect(uploadFile.mock.calls[0]).toEqual([7, expect.objectContaining({ path: '/files/good.txt' })])
  })
})
