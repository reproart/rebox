import type { DragEndEvent } from '@dnd-kit/core'
import {
  closestCenter,
  DndContext,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Flex } from '@mantine/core'
import { IconLoader2 } from '@tabler/icons-react'
import { useRouterState } from '@tanstack/react-router'
import { type CSSProperties, type MutableRefObject, useCallback, useMemo, useState } from 'react'
import { Virtuoso } from 'react-virtuoso'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '@/stores/settingsStore'
import { hasAllTags } from '@shared/tags'
import { nameForTags } from '@shared/telegram-tag'
import { useAllSessionMeta, useSessionList } from '@/stores/chatStore'
import { useUIStore } from '@/stores/uiStore'
import { type ActivityGroupKey, type ListEntry, withActivityHeaders } from '@/utils/session-groups'
import { reorderSessions } from '@/stores/sessionActions'
import SessionItem from './SessionItem'

export interface Props {
  sessionListViewportRef: MutableRefObject<HTMLDivElement | null>
}

/** The end of the list while more chats are being loaded */
const LoadingMore = () => (
  <Flex justify="center" py="xs">
    <IconLoader2 size={16} className="animate-spin" style={{ color: 'var(--mantine-color-dimmed)' }} />
  </Flex>
)
const WITH_LOADER = { Footer: LoadingMore }
const NO_FOOTER = {}

export default function SessionList(props: Props) {
  const { sessionMetaList: pagedSessions, fetchNextPage, hasNextPage, isFetchingNextPage } = useSessionList()
  // Rebox: filtered by tags, the list is every chat that has all of them, not the pages loaded so far
  const tagFilter = useUIStore((s) => s.tagFilter)
  const filtering = tagFilter.length > 0
  const allSessions = useAllSessionMeta(filtering)
  const sortedSessions = useMemo(
    () => (filtering ? (allSessions ?? []).filter((s) => hasAllTags(nameForTags(s), tagFilter)) : pagedSessions),
    [filtering, allSessions, tagFilter, pagedSessions]
  )
  const [activeDragId, setActiveDragId] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 250,
        tolerance: 10,
      },
    }),
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 10,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )
  const onDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id))
  }
  const onDragEnd = async (event: DragEndEvent) => {
    setActiveDragId(null)
    // a filtered list is not the whole order: there is no dragging in it
    if (!event.over || filtering) {
      return
    }
    if (!sortedSessions) {
      return
    }
    const activeId = String(event.active.id)
    const overId = String(event.over.id)
    if (activeId !== overId) {
      const oldIndex = sortedSessions.findIndex((s) => s.id === activeId)
      const newIndex = sortedSessions.findIndex((s) => s.id === overId)
      if (oldIndex < 0 || newIndex < 0) {
        return
      }
      await reorderSessions(oldIndex, newIndex)
    }
  }
  const onDragCancel = () => {
    setActiveDragId(null)
  }
  const activeDragSession = useMemo(
    () => sortedSessions?.find((session) => session.id === activeDragId),
    [activeDragId, sortedSessions]
  )
  // by activity (the default), the chats are grouped under headings by when they were last written in
  const byActivity = useSettingsStore((s) => s.chatListSort !== 'manual')
  const { t } = useTranslation()
  const groupLabels: Record<ActivityGroupKey, string> = {
    pinned: t('Pinned'),
    today: t('Today'),
    yesterday: t('Yesterday'),
    week: t('Previous 7 days'),
    month: t('Previous 30 days'),
    older: t('Older'),
  }
  const entries = useMemo<ListEntry[]>(
    () =>
      byActivity
        ? withActivityHeaders(sortedSessions ?? [])
        : (sortedSessions ?? []).map((session) => ({ type: 'session' as const, session })),
    [byActivity, sortedSessions]
  )
  const sortableSessionIds = useMemo(() => sortedSessions?.map((session) => session.id) ?? [], [sortedSessions])
  const routerState = useRouterState()
  const onEndReached = useCallback(() => {
    if (!filtering && hasNextPage && !isFetchingNextPage) {
      fetchNextPage()
    }
  }, [filtering, hasNextPage, isFetchingNextPage, fetchNextPage])
  const virtuosoComponents = hasNextPage && !filtering ? WITH_LOADER : NO_FOOTER

  return (
    <>
      <DndContext
        modifiers={[restrictToVerticalAxis]}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
        {filtering && allSessions !== null && sortedSessions && sortedSessions.length === 0 && (
          <div className="px-4 py-3 text-xs text-chatbox-tint-tertiary">{t('No chat has all the chosen tags.')}</div>
        )}
        {sortedSessions && (
          <SortableContext items={sortableSessionIds} strategy={verticalListSortingStrategy}>
            <Virtuoso
              style={{ flex: 1 }}
              data={entries}
              computeItemKey={(_index, entry) => (entry.type === 'header' ? `group-${entry.key}` : entry.session.id)}
              scrollerRef={(ref) => {
                if (ref instanceof HTMLDivElement) {
                  props.sessionListViewportRef.current = ref
                }
              }}
              endReached={onEndReached}
              components={virtuosoComponents}
              itemContent={(_index, entry) =>
                entry.type === 'header' ? (
                  <GroupHeading label={groupLabels[entry.key]} first={_index === 0} />
                ) : (
                  <SortableItem id={entry.session.id}>
                    <SessionItem
                      selected={routerState.location.pathname === `/session/${entry.session.id}`}
                      session={entry.session}
                    />
                  </SortableItem>
                )
              }
            />
            <DragOverlay>
              {activeDragSession ? (
                <div className="pointer-events-none">
                  <SessionItem
                    selected={routerState.location.pathname === `/session/${activeDragSession.id}`}
                    session={activeDragSession}
                  />
                </div>
              ) : null}
            </DragOverlay>
          </SortableContext>
        )}
      </DndContext>
    </>
  )
}

function GroupHeading(props: { label: string; first: boolean }) {
  return (
    <div className={`px-3 pb-1 text-xs font-medium text-chatbox-tint-tertiary ${props.first ? 'pt-1' : 'pt-3'}`}>
      {props.label}
    </div>
  )
}

function SortableItem(props: { id: string; children?: React.ReactNode }) {
  const { id, children } = props
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } = useSortable({ id })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0 : undefined,
  }
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      {children}
    </div>
  )
}
