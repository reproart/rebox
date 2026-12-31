import { Dialog, DialogContent, useTheme } from '@mui/material'
import type { Session } from '@shared/types'
import { useAtomValue } from 'jotai'
import { Loader2, ScanSearch } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Message from '@/components/chat/Message'
import Mark from '@/components/common/Mark'
import { BlockCodeCollapsedStateProvider } from '@/components/Markdown'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { cn } from '@/lib/utils'
import { currentSessionIdAtom } from '@/stores/atoms'
import { type MeaningHit, searchByMeaning } from '@/packages/meaning-search'
import { searchSessions } from '@/stores/sessionHelpers'
import { useUIStore } from '@/stores/uiStore'
import * as scrollActions from '../stores/scrollActions'
import { switchCurrentSession } from '../stores/sessionActions'

type Props = {}

export default function SearchDialog(props: Props) {
  const isSmallScreen = useIsSmallScreen()
  const open = useUIStore((s) => s.openSearchDialog)
  const setOpen = useUIStore((s) => s.setOpenSearchDialog)
  const globalOnly = useUIStore((s) => s.searchDialogGlobalOnly)
  const [mode, setMode] = useState<'command' | 'search-result'>('command')
  const [loading, setLoading] = useState<boolean>(false)
  const [searchInput, _setSearchInput] = useState('')
  const [searchResult, setSearchResult] = useState<Session[]>([])
  const [searchResultMarks, setSearchResultMarks] = useState<string[]>([])
  // messages that say the thing in other words, found after the ones with the very words
  const [meaning, setMeaning] = useState<{ hits: MeaningHit[]; status: 'idle' | 'running' | 'done' | 'no-model' }>({
    hits: [],
    status: 'idle',
  })
  // the number of the search that is wanted: what an earlier one still finds is dropped
  const run = useRef(0)
  const theme = useTheme()
  const { t } = useTranslation()
  const ref = useRef<HTMLInputElement>(null)

  const currentSessionId = useAtomValue(currentSessionIdAtom)

  useEffect(() => {
    if (open) {
      setTimeout(() => {
        ref.current?.focus()
        ref.current?.select() // 全选
      }, 200) // 延迟200毫秒，等待组件元素挂载完成
    }
  }, [open])
  useEffect(() => {
    if (!open) run.current++
  }, [open])
  const onSearchInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget.value
    run.current++
    setMode('command')
    _setSearchInput(input)
  }
  const onSearchClick = async (flag: 'current-session' | 'global') => {
    if (!searchInput.trim()) return
    const mine = ++run.current
    const stale = () => run.current !== mine
    setMode('search-result')
    setSearchResult([])
    setMeaning({ hits: [], status: 'idle' })
    setLoading(true)
    if (flag === 'current-session' && !currentSessionId) {
      setLoading(false)
      return
    }
    const sessionId = flag === 'current-session' ? (currentSessionId ?? undefined) : undefined
    const shown = new Set<string>()
    const byWords = searchSessions(searchInput, sessionId, (batches) => {
      if (stale()) return
      for (const found of batches) for (const m of found.messages) shown.add(`${found.id}:${m.id}`)
      setSearchResult((prev) => [...prev, ...batches])
    })
    setSearchResultMarks([searchInput])
    setLoading(false)
    ref.current?.select() // 搜索后全选输入框，方便删除回退
    try {
      await byWords
      if (stale()) return
      setMeaning({ hits: [], status: 'running' })
      const status = await searchByMeaning(searchInput, {
        sessionId,
        exclude: shown,
        stale,
        onResult: (hits) => !stale() && setMeaning({ hits, status: 'running' }),
      })
      if (!stale()) setMeaning((prev) => ({ ...prev, status }))
    } catch (e) {
      console.error('search failed', e)
      if (!stale()) setMeaning((prev) => ({ ...prev, status: 'done' }))
    }
  }
  /** shows the message that was found, in its chat */
  const jumpTo = (targetSessionId: string, targetMessageId: string) => {
    const needsSwitch = currentSessionId !== targetSessionId

    if (needsSwitch) {
      switchCurrentSession(targetSessionId)
    }

    setOpen(false)

    // Scroll with retry mechanism to ensure message is visible
    const tryScroll = async (attempt = 0, maxAttempts = 10) => {
      const delay = needsSwitch ? (attempt === 0 ? 300 : 200) : 100
      await new Promise((resolve) => setTimeout(resolve, delay))

      const success = await scrollActions.scrollToMessage(targetSessionId, targetMessageId)

      if (!success && attempt < maxAttempts) {
        tryScroll(attempt + 1, maxAttempts)
      }
    }

    tryScroll()
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (globalOnly && e.key === 'Enter' && searchInput.trim()) {
      e.preventDefault()
      onSearchClick('global')
    }
  }
  return (
    // 通过显隐的方式控制组件，避免组件重复卸载挂载导致的状态丢失，主要是希望保持搜索结果的选中状态，这样用户体验会好很多
    <Dialog
      open={open}
      // what was found stays for the next time. It was "open" all the time and hidden with a style: while a dialog is
      // open the rest of the page is hidden from screen readers, so for them the app had no buttons at all.
      keepMounted
      transitionDuration={0}
      onClose={() => setOpen(false)}
      fullWidth
      maxWidth={mode === 'search-result' ? 'md' : 'sm'}
    >
      <DialogContent sx={{ padding: '0.5rem' }}>
        <Command shouldFilter={false} filter={(value, search) => 1}>
          <CommandInput
            ref={ref}
            autoFocus={!isSmallScreen}
            value={searchInput}
            onInput={onSearchInput}
            onKeyDown={onKeyDown}
            className={cn('border-none', 'shadow-none', theme.palette.mode === 'dark' ? 'text-white' : 'text-black')}
            placeholder={globalOnly ? t('Search conversations') + '...' : t('Type a command or search') + '...'}
          />
          {mode === 'command' && !globalOnly && (
            <CommandList>
              <CommandEmpty>{t('No results found')}</CommandEmpty>
              <CommandGroup heading={t('Search')}>
                <CommandItem
                  value="search-current-session"
                  className={cn(
                    theme.palette.mode === 'dark' ? 'aria-selected:bg-slate-500' : 'aria-selected:bg-slate-100'
                  )}
                  onSelect={() => onSearchClick('current-session')}
                >
                  <ScanSearch className="mr-2 h-4 w-4" />
                  <span>
                    {t('Search in Current Conversation')}
                    {searchInput.length > 0 ? ` "${searchInput}"` : ''}
                  </span>
                </CommandItem>
                <CommandItem
                  value="search-global"
                  className={cn(
                    theme.palette.mode === 'dark' ? 'aria-selected:bg-slate-500' : 'aria-selected:bg-slate-100'
                  )}
                  onSelect={() => onSearchClick('global')}
                >
                  <ScanSearch className="mr-2 h-4 w-4" />
                  <span>
                    {t('Search All Conversations')}
                    {searchInput.length > 0 ? ` "${searchInput}"` : ''}
                  </span>
                </CommandItem>
              </CommandGroup>
              {/* <CommandGroup heading="对话">
                            <CommandItem>
                                <ScanSearch className="mr-2 h-4 w-4" />
                                <span>创建新对话</span>
                            </CommandItem>
                            <CommandItem>
                                <ScanSearch className="mr-2 h-4 w-4" />
                                <span>清空当前对话</span>
                            </CommandItem>
                        </CommandGroup>
                        <CommandSeparator />
                        <CommandGroup heading="Settings">
                            <CommandItem>
                                <User className="mr-2 h-4 w-4" />
                                <span>Profile</span>
                                <CommandShortcut>⌘P</CommandShortcut>
                            </CommandItem>
                            <CommandItem>
                                <CreditCard className="mr-2 h-4 w-4" />
                                <span>Billing</span>
                                <CommandShortcut>⌘B</CommandShortcut>
                            </CommandItem>
                            <CommandItem>
                                <Settings className="mr-2 h-4 w-4" />
                                <span>Settings</span>
                                <CommandShortcut>⌘S</CommandShortcut>
                            </CommandItem>
                        </CommandGroup> */}
            </CommandList>
          )}
          {mode === 'search-result' && loading && (
            <div className="flex justify-center items-center">
              <Loader2 className="animate-spin" />
            </div>
          )}
          {mode === 'search-result' && !loading && (
            <BlockCodeCollapsedStateProvider defaultCollapsed={true}>
              <Mark marks={[searchInput]}>
                <CommandList>
                  {meaning.status !== 'running' && <CommandEmpty>{t('No results found')}</CommandEmpty>}
                  {searchResult.map((result, i) => (
                    <CommandGroup
                      key={i}
                      heading={`${t('Chat')} "${result.name}":`}
                      className={cn('[&_[cmdk-group-heading]]:font-bold', '[&_[cmdk-group-heading]]:opacity-50')}
                    >
                      {result.messages.map((message, j) => (
                        <CommandItem
                          key={`${i}-${j}`}
                          value={`result-${i}-${j}`}
                          className={cn(
                            theme.palette.mode === 'dark' ? 'bg-slate-600' : 'bg-slate-50',
                            theme.palette.mode === 'dark' ? 'aria-selected:bg-slate-500' : 'aria-selected:bg-slate-200',
                            'my-1',
                            'cursor-pointer',
                            'bg-opacity-50'
                          )}
                          onSelect={() => jumpTo(result.id, message.id)}
                        >
                          {/* 下面这个隐藏元素，是为了避免这个问题：
                                                        当搜索结果列表中出现重复的元素（相同的消息），此时键盘上下键选中第二条重复消息，继续按向下键会错误切换到第一条重复消息；并且当选中其中一条消息时，重复的消息同样会有选中的显示样式。
                                                        这些异常都会影响使用。我猜测可能和默认行为是根据元素内容进行判断的，因此加上这个唯一的隐藏元素可以规避问题。 */}
                          <span className="hidden">
                            {result.id}-{message.id}-{i}-{j}
                          </span>
                          <Message
                            id={message.id}
                            key={'msg-' + message.id}
                            sessionId={result.id}
                            sessionType={result.type || 'chat'}
                            msg={message}
                            className="w-full"
                            buttonGroup="none"
                            small
                            assistantAvatarKey={result.assistantAvatarKey}
                            sessionPicUrl={result.picUrl}
                          />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ))}
                  {meaning.hits.length > 0 && (
                    <CommandGroup
                      heading={t('Found by meaning')}
                      className={cn(
                        'no-mark [&_[cmdk-group-heading]]:font-bold',
                        '[&_[cmdk-group-heading]]:opacity-50'
                      )}
                    >
                      {meaning.hits.map((hit) => (
                        <CommandItem
                          key={`${hit.session.id}:${hit.message.id}`}
                          value={`meaning-${hit.session.id}-${hit.message.id}`}
                          className={cn(
                            theme.palette.mode === 'dark' ? 'bg-slate-600' : 'bg-slate-50',
                            theme.palette.mode === 'dark' ? 'aria-selected:bg-slate-500' : 'aria-selected:bg-slate-200',
                            'my-1 cursor-pointer flex-col items-stretch bg-opacity-50'
                          )}
                          onSelect={() => jumpTo(hit.session.id, hit.message.id)}
                        >
                          <div className="no-mark-text text-xs opacity-60" data-testid="meaning-hit">
                            {t('Chat')} "{hit.session.name}" · {Math.round(hit.similarity * 100)}%
                          </div>
                          {/* the part of the message that matched, not the whole of it */}
                          <Message
                            id={hit.message.id}
                            key={`meaning-${hit.message.id}`}
                            sessionId={hit.session.id}
                            sessionType={hit.session.type || 'chat'}
                            msg={{ ...hit.message, contentParts: [{ type: 'text', text: hit.passage }] }}
                            className="w-full"
                            buttonGroup="none"
                            small
                            assistantAvatarKey={hit.session.assistantAvatarKey}
                            sessionPicUrl={hit.session.picUrl}
                          />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                  {meaning.status === 'running' && (
                    <div className="flex items-center justify-center gap-2 py-2 text-xs opacity-60">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {t('Searching by meaning…')}
                    </div>
                  )}
                  {meaning.status === 'no-model' && (
                    <div className="px-2 py-2 text-xs opacity-60">
                      {t('Install the local embedding model (Settings → Knowledge Base) to search by meaning too.')}
                    </div>
                  )}
                </CommandList>
              </Mark>
            </BlockCodeCollapsedStateProvider>
          )}
        </Command>
      </DialogContent>
    </Dialog>
  )
}
