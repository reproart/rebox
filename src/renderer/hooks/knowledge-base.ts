import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import platform from '@/platform'
import { uiStore } from '@/stores/uiStore'

const useKnowledgeBases = () => {
  const fetchKnowledgeBases = async () => {
    const knowledgeBaseController = platform.getKnowledgeBaseController()
    return knowledgeBaseController.list()
  }
  const query = useQuery({
    queryKey: ['knowledge-bases'],
    queryFn: fetchKnowledgeBases,
  })
  const { data } = query
  useEffect(() => {
    if (data) uiStore.getState().keepKnowledgeBases(data.map((kb) => kb.id))
  }, [data])
  return query
}

/** There are no knowledge bases on Windows ARM: the database has no build for it. True until it is known. */
const useKnowledgeBasesSupported = () => {
  const { data } = useQuery({
    queryKey: ['knowledge-bases-supported'],
    queryFn: async () => !((await platform.getPlatform()) === 'win32' && (await platform.getArch()) === 'arm64'),
    staleTime: Number.POSITIVE_INFINITY,
  })
  return data ?? true
}

const useKnowledgeBaseFilesCount = (kbId: number | null) => {
  const fetchFilesCount = async () => {
    if (!kbId) return 0
    const knowledgeBaseController = platform.getKnowledgeBaseController()
    return knowledgeBaseController.countFiles(kbId)
  }

  return useQuery({
    queryKey: ['knowledge-base-files-count', kbId],
    queryFn: fetchFilesCount,
    enabled: !!kbId,
  })
}

const useKnowledgeBaseFiles = (kbId: number | null, pageSize = 20) => {
  const fetchFiles = async ({ pageParam = 0 }) => {
    if (!kbId) return { files: [], nextCursor: null }

    const knowledgeBaseController = platform.getKnowledgeBaseController()
    const files = await knowledgeBaseController.listFilesPaginated(kbId, pageParam * pageSize, pageSize)

    return {
      files,
      nextCursor: files.length === pageSize ? pageParam + 1 : null,
    }
  }

  return useInfiniteQuery({
    queryKey: ['knowledge-base-files', kbId, pageSize],
    queryFn: fetchFiles,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!kbId,
    initialPageParam: 0,
  })
}

// Hook to invalidate cache when files are modified
const useKnowledgeBaseFilesActions = () => {
  const queryClient = useQueryClient()

  const invalidateFiles = (kbId: number) => {
    queryClient.invalidateQueries({ queryKey: ['knowledge-base-files', kbId] })
    queryClient.invalidateQueries({ queryKey: ['knowledge-base-files-count', kbId] })
  }

  return { invalidateFiles }
}

export {
  useKnowledgeBases,
  useKnowledgeBasesSupported,
  useKnowledgeBaseFilesCount,
  useKnowledgeBaseFiles,
  useKnowledgeBaseFilesActions,
}
