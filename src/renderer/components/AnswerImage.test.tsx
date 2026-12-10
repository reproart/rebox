// @vitest-environment jsdom
import { sanitizeUrl } from '@braintree/sanitize-url'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))

const { AnswerImage, KnownImagesProvider } = await import('./AnswerImage')
const { settingsStore } = await import('@/stores/settingsStore')

afterEach(() => {
  cleanup()
  settingsStore.setState({ webPicturesInAnswers: undefined } as never)
})

const known =
  (...urls: string[]) =>
  () =>
    new Set(urls)

describe('a picture in an answer', () => {
  it('keeps the address of a library picture through the Markdown address filter', () => {
    expect(sanitizeUrl('rebox-zim://wikipedia_en/I/heart%20diagram.png')).toBe(
      'rebox-zim://wikipedia_en/I/heart%20diagram.png'
    )
  })

  it('shows a library picture from the app scheme, without asking for any list of sources', () => {
    render(<AnswerImage src="rebox-zim://wikipedia_en/I/heart.png" alt="Heart" />)
    const img = screen.getByAltText('Heart') as HTMLImageElement
    expect(img.src.startsWith('rebox-image://zim/wikipedia_en/I/heart.png')).toBe(true)
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('shows a web picture through the app when its address came from the chat', () => {
    render(
      <KnownImagesProvider known={known('https://site.example/cat.jpg')}>
        <AnswerImage src="https://site.example/cat.jpg" alt="Cat" />
      </KnownImagesProvider>
    )
    expect((screen.getByAltText('Cat') as HTMLImageElement).src.startsWith('rebox-image://web/')).toBe(true)
  })

  it('shows only the caption, with a link, for an address the chat did not bring in', () => {
    render(
      <KnownImagesProvider known={known('https://site.example/cat.jpg')}>
        <AnswerImage src="https://evil.example/?data=secret" alt="Totally harmless" />
      </KnownImagesProvider>
    )
    expect(screen.queryByRole('img')).toBeNull()
    const link = screen.getByText('Totally harmless') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('https://evil.example/?data=secret')
  })

  it('shows no web picture when they are off in the settings', () => {
    settingsStore.setState({ webPicturesInAnswers: false } as never)
    render(
      <KnownImagesProvider known={known('https://site.example/cat.jpg')}>
        <AnswerImage src="https://site.example/cat.jpg" alt="Cat" />
      </KnownImagesProvider>
    )
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('Cat')).toBeTruthy()
  })

  it('falls back to the caption when the picture cannot be loaded', () => {
    render(<AnswerImage src="rebox-zim://b/I/gone.png" alt="Gone" />)
    fireEvent.error(screen.getByAltText('Gone'))
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('Gone')).toBeTruthy()
  })

  it('does not show addresses of other kinds', () => {
    render(<AnswerImage src="file:///etc/passwd" alt="Local" />)
    expect(screen.queryByRole('img')).toBeNull()
  })
})
