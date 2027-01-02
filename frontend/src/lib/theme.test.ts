import { readFileSync } from 'node:fs'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCENTS, THEMES } from './themes'

const THEME_KEY = 'isapantry-theme'
const ACCENT_KEY = 'isapantry-accent'
const root = document.documentElement
const initScript = readFileSync('public/theme-init.js', 'utf8')
const css = readFileSync('src/index.css', 'utf8')
const backgrounds = Object.fromEntries(
  THEMES.map(({ id }) => {
    const block = css.split(`[data-theme='${id}'] {`)[1].split('}')[0]
    return [id, /--background: (#\w+);/.exec(block)![1]]
  }),
)

const onScreen = () => ({
  theme: root.dataset.theme,
  accent: root.dataset.accent,
  dark: root.classList.contains('dark'),
})
const statusBar = () => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content

let device: { matches: boolean; change: () => void }

/** A new page on a device that is set to dark or light. */
async function open({ deviceDark = false } = {}) {
  const handlers: (() => void)[] = []
  device = { matches: deviceDark, change: () => handlers.forEach((handler) => handler()) }
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return device.matches
    },
    addEventListener: (_: string, handler: () => void) => handlers.push(handler),
  }))
  vi.resetModules()
  // The script that index.html loads before the bundle.
  new Function(initScript)()
  return import('./theme')
}

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="" />'
  root.removeAttribute('style')
  root.removeAttribute('class')
  delete root.dataset.theme
  delete root.dataset.accent
})

describe('before the bundle is loaded', () => {
  it.each([
    { stored: null, deviceDark: true, shown: 'latte' },
    { stored: null, deviceDark: false, shown: 'latte' },
    { stored: 'nonsense', deviceDark: true, shown: 'latte' },
    { stored: 'constructor', deviceDark: true, shown: 'latte' },
    { stored: 'device', deviceDark: true, shown: 'mocha' },
    { stored: 'device', deviceDark: false, shown: 'latte' },
    ...THEMES.map(({ id, dark }) => ({ stored: id, deviceDark: !dark, shown: id })),
  ])(
    'shows $shown with $stored stored and dark=$deviceDark on the device',
    async ({ stored, deviceDark, shown }) => {
      if (stored) localStorage.setItem(THEME_KEY, stored)
      const { useTheme } = await open({ deviceDark })

      expect(onScreen()).toEqual({ theme: shown, accent: 'flamingo', dark: shown !== 'latte' })
      expect(statusBar()).toBe(backgrounds[shown])
      // The application gives the same answer after it, or the page would change colour.
      const { result } = renderHook(() => useTheme())
      expect(result.current).toMatchObject({ shown, accent: 'flamingo', dark: shown !== 'latte' })
    },
  )

  it.each(ACCENTS)('shows the accent %s', async (accent) => {
    localStorage.setItem(ACCENT_KEY, accent)
    const { useTheme } = await open()

    expect(onScreen().accent).toBe(accent)
    expect(renderHook(() => useTheme()).result.current.accent).toBe(accent)
  })
})

describe('choosing', () => {
  it('shows it, tells the page and remembers it', async () => {
    const { setAppearance, useTheme } = await open()
    const { result } = renderHook(() => useTheme())

    act(() => setAppearance('frappe', 'peach'))

    expect(onScreen()).toEqual({ theme: 'frappe', accent: 'peach', dark: true })
    expect(result.current.chosen).toEqual({ theme: 'frappe', accent: 'peach' })
    expect(localStorage.getItem(THEME_KEY)).toBe('frappe')
    expect(localStorage.getItem(ACCENT_KEY)).toBe('peach')
  })

  it('goes back to Latte and flamingo without a choice, also on a dark device', async () => {
    localStorage.setItem(THEME_KEY, 'mocha')
    localStorage.setItem(ACCENT_KEY, 'red')
    const { setAppearance } = await open({ deviceDark: true })

    setAppearance(null, null)

    expect(onScreen()).toEqual({ theme: 'latte', accent: 'flamingo', dark: false })
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
    expect(localStorage.getItem(ACCENT_KEY)).toBeNull()
  })

  it('ignores what only a newer version knows', async () => {
    const { setAppearance } = await open()
    setAppearance('solarized', 'chartreuse')
    expect(onScreen()).toEqual({ theme: 'latte', accent: 'flamingo', dark: false })
  })

  it('gives the status bar the colour of the page', async () => {
    const { setAppearance } = await open()
    // The stylesheet is not loaded here, so this stands in for it.
    root.style.setProperty('--background', ' #123456')
    setAppearance('macchiato', null)
    expect(statusBar()).toBe('#123456')
  })

  it('works without storage, for as long as the page is open', async () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    const { setAppearance } = await open({ deviceDark: true })
    expect(onScreen().theme).toBe('latte')

    setAppearance('device', 'green')

    expect(onScreen()).toEqual({ theme: 'mocha', accent: 'green', dark: true })
  })
})

describe('a change from outside', () => {
  it('follows the device when that was chosen', async () => {
    const { setAppearance } = await open()
    setAppearance('device', null)
    expect(onScreen().theme).toBe('latte')
    expect(localStorage.getItem(THEME_KEY)).toBe('device')

    device.matches = true
    device.change()
    expect(onScreen()).toMatchObject({ theme: 'mocha', dark: true })
    device.matches = false
    device.change()
    expect(onScreen()).toMatchObject({ theme: 'latte', dark: false })
  })

  it.each([null, 'frappe'])('ignores the device with %s', async (theme) => {
    const { setAppearance } = await open()
    setAppearance(theme, null)
    device.matches = true
    device.change()
    expect(onScreen().theme).toBe(theme ?? 'latte')
  })

  it('follows a choice in another tab, and ignores other keys', async () => {
    await open()
    localStorage.setItem(THEME_KEY, 'mocha')

    window.dispatchEvent(new StorageEvent('storage', { key: 'isapantry-language' }))
    expect(onScreen().theme).toBe('latte')

    window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY }))
    expect(onScreen().theme).toBe('mocha')
  })

  it('goes back to the default when another tab clears the storage', async () => {
    localStorage.setItem(THEME_KEY, 'mocha')
    await open()
    localStorage.clear()

    window.dispatchEvent(new StorageEvent('storage', { key: null }))

    expect(onScreen().theme).toBe('latte')
  })
})
