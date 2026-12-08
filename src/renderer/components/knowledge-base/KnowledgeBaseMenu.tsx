import { Button, Flex, Group, Menu, Text } from '@mantine/core'
import type { KnowledgeBase } from '@shared/types'
import type { ZimBook } from '@shared/zim'
import { IconBook, IconCheck, IconFile, IconSettings2 } from '@tabler/icons-react'
import { Link } from '@tanstack/react-router'
import { PlusIcon } from 'lucide-react'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnowledgeBases } from '@/hooks/knowledge-base'
import { useZimLibrary } from '@/hooks/zim'

type Props = {
  /** knowledge bases attached to the chat: several can be on at once */
  selectedKnowledgeBases?: number[]
  /** ZIM books attached to the session (several at once, alongside the knowledge base) */
  selectedZimBooks?: string[]
  onToggleZimBook?: (book: ZimBook) => void
  children?: React.ReactNode
  onSelect?: (kb: KnowledgeBase | null) => void
  opened?: boolean
  setOpened?: (opened: boolean) => void
}

const KnowledgeBaseMenu: FC<Props> = (props) => {
  const { data: knowledgeBases } = useKnowledgeBases()
  const { status: zim } = useZimLibrary()
  const zimBooks = zim?.books ?? []
  const { t } = useTranslation()

  return (
    <Menu
      trigger="hover"
      openDelay={100}
      closeDelay={100}
      position="top"
      shadow="md"
      keepMounted
      // 使用动画延迟消失，保证点击后能看到选中状态
      transitionProps={{
        transition: 'pop',
        duration: 200,
      }}
    >
      <Menu.Target>{props.children}</Menu.Target>
      <Menu.Dropdown className="min-w-40">
        <Flex justify="space-between">
          <Menu.Label fw={600}>{t('Knowledge Base')}</Menu.Label>
          <Menu.Label>
            <Link to="/settings/knowledge-base">
              <IconSettings2 size={16} color="var(--chatbox-tint-tertiary)" />
            </Link>
          </Menu.Label>
        </Flex>
        {knowledgeBases?.map((kb) => (
          <Menu.Item key={kb.id} closeMenuOnClick={false} onClick={() => props.onSelect?.(kb)}>
            <Flex justify="space-between" align="center" gap="xs">
              <Flex gap="xs" align="center">
                <IconFile size={14} />
                <Text c={props.selectedKnowledgeBases?.includes(kb.id) ? 'chatbox-brand' : ''}>{kb.name}</Text>
              </Flex>
              {props.selectedKnowledgeBases?.includes(kb.id) && (
                <IconCheck size={14} color="var(--chatbox-tint-brand)" />
              )}
            </Flex>
          </Menu.Item>
        ))}
        {zimBooks.length > 0 && (
          <>
            <Menu.Divider />
            <Menu.Label fw={600}>{t('ZIM libraries')}</Menu.Label>
            {zimBooks.map((book) => {
              const selected = props.selectedZimBooks?.includes(book.id)
              return (
                <Menu.Item key={book.id} closeMenuOnClick={false} onClick={() => props.onToggleZimBook?.(book)}>
                  <Flex justify="space-between" align="center" gap="xs">
                    <Flex gap="xs" align="center">
                      <IconBook size={14} />
                      <Text c={selected ? 'chatbox-brand' : ''}>{book.title || book.id}</Text>
                    </Flex>
                    {selected && <IconCheck size={14} color="var(--chatbox-tint-brand)" />}
                  </Flex>
                </Menu.Item>
              )
            })}
          </>
        )}
        {knowledgeBases?.length === 0 && zimBooks.length === 0 && (
          <Group justify="center" className="w-full">
            <Link to="/settings/knowledge-base" className="w-full">
              <Button size="xs" variant="light" w="100%">
                <PlusIcon size={14} className="mr-1" />
                {t('Create')}
              </Button>
            </Link>
          </Group>
        )}
      </Menu.Dropdown>
    </Menu>
  )
}

export default KnowledgeBaseMenu
