// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ hasOAuth: false, isDesktop: true, login: vi.fn(), cancel: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/useOAuth', () => ({
  useOAuth: () => ({ isDesktop: h.isDesktop, hasOAuth: h.hasOAuth, loginCallback: h.login, cancel: h.cancel }),
}))

import { ChatGptSignIn } from './ChatGptSignIn'

const done = vi.fn()
const show = () =>
  render(
    <MantineProvider>
      <ChatGptSignIn onSignedIn={done} />
    </MantineProvider>
  )
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  h.hasOAuth = false
  h.isDesktop = true
  h.login.mockReset()
  h.cancel.mockReset()
  done.mockReset()
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

it('waits for the browser, can be cancelled, and then offers itself again without an error', async () => {
  let end: (r: object) => void = () => undefined
  h.login.mockReturnValue(
    new Promise((r) => {
      end = r
    })
  )
  show()
  await press('Sign in with ChatGPT')
  expect(screen.getByText('Finish signing in in your browser…')).toBeTruthy()
  await press('Cancel')
  expect(h.cancel).toHaveBeenCalled()
  await act(async () => end({ success: false, error: 'Login cancelled' }))
  expect(screen.getByRole('button', { name: 'Sign in with ChatGPT' })).toBeTruthy()
  expect(screen.queryByText('Login cancelled')).toBeNull()
  expect(done).not.toHaveBeenCalled()
})

it('tells when it is done, and when another sign-in is in the way', async () => {
  h.login.mockResolvedValueOnce({ success: false, error: 'listen EADDRINUSE: address already in use 127.0.0.1:1455' })
  h.login.mockResolvedValueOnce({ success: true })
  show()
  await press('Sign in with ChatGPT')
  expect(screen.getByText(/Another sign-in to ChatGPT is open/)).toBeTruthy()
  await press('Sign in with ChatGPT')
  expect(done).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(/Another sign-in/)).toBeNull()
})

it('shows that the account is there, and is not offered outside the desktop app', () => {
  h.hasOAuth = true
  show()
  expect(screen.getByText('Logged in')).toBeTruthy()
  cleanup()
  h.isDesktop = false
  show()
  expect(screen.queryByTestId('chatgpt-sign-in')).toBeNull()
})
