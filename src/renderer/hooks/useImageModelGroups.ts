import { useMemo } from 'react'
import { type ImageModelGroup, imageModelGroups } from '@/packages/image-models'
import { useProviders } from './useProviders'

export type { ImageModelGroup, ImageModelOption } from '@/packages/image-models'

export function useImageModelGroups(): ImageModelGroup[] {
  const { providers } = useProviders()
  return useMemo(() => imageModelGroups(providers), [providers])
}
