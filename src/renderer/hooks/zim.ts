import { useQuery } from '@tanstack/react-query'
import { getZimStatus, isZimSupported } from '@/packages/zim'
import { useSettingsStore } from '@/stores/settingsStore'

/** kiwix-serve state and the books of the ZIM files added in settings (polled while downloading) */
export function useZimLibrary() {
  const files = useSettingsStore((s) => s.zimLibrary?.files) ?? []
  const query = useQuery({
    queryKey: ['zim-status', files],
    queryFn: () => getZimStatus(files),
    enabled: isZimSupported(),
    refetchInterval: (q) => (q.state.data?.kiwix.state === 'downloading' ? 700 : false),
  })
  return { files, status: query.data ?? null, refetch: query.refetch, isLoading: query.isLoading }
}
