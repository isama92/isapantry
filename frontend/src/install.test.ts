import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCENT, DEFAULT_THEME } from './lib/themes'

// Nothing else looks at these files. A mistake in them only shows on a phone, where the app can then
// no longer be installed.
const html = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html')
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as {
  [key: string]: unknown
  icons: { src: string; sizes: string; purpose: string }[]
}
const css = readFileSync('src/index.css', 'utf8')
const href = (selector: string) => html.querySelector(selector)?.getAttribute('href')
const meta = (name: string) =>
  html.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? ''

/** Width and height, and whether it can be transparent, from the header of a PNG. */
function png(path: string) {
  const file = readFileSync(`public${path}`)
  expect(file.subarray(1, 4).toString()).toBe('PNG')
  // Colour type 2 is the only one in colour that cannot be transparent.
  const transparent = file[25] !== 2
  return { size: `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`, transparent }
}

describe('the manifest', () => {
  it('has what a browser asks for before it installs', () => {
    expect(href('link[rel="manifest"]')).toBe('/manifest.webmanifest')
    expect(manifest).toMatchObject({
      name: 'isapantry',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    })
    const plain = manifest.icons.filter(({ purpose }) => purpose === 'any')
    expect(plain.map(({ sizes }) => sizes)).toEqual(['192x192', '512x512'])
  })

  it('has icons of the size that it says', () => {
    for (const { src, sizes } of manifest.icons) expect(png(src).size).toBe(sizes)
  })

  it('opens with the colour of the icon', () => {
    const icon = readFileSync('public/favicon.svg', 'utf8')
    const background = /<rect [^>]*fill="(#\w+)"/.exec(icon)![1]
    expect(manifest.background_color).toBe(background)
  })

  it('has an icon that Android can cut to its own shape, filled to the edges', () => {
    const maskable = manifest.icons.find(({ purpose }) => purpose === 'maskable')!
    expect(png(maskable.src).transparent).toBe(false)
  })
})

describe('index.html', () => {
  it('has an icon for iOS, which shows black where it is transparent', () => {
    expect(png(href('link[rel="apple-touch-icon"]')!)).toEqual({
      size: '180x180',
      transparent: false,
    })
  })

  it('uses the whole screen, and can be zoomed', () => {
    expect(meta('viewport')).toContain('viewport-fit=cover')
    expect(meta('viewport')).not.toMatch(/maximum-scale|user-scalable/)
  })

  it('sets the theme before the page is painted', () => {
    const script = html.querySelector('head script[src="/theme-init.js"]')!
    expect(script.hasAttribute('defer') || script.hasAttribute('async')).toBe(false)
    expect(script.getAttribute('type')).toBeNull()
    // It fills in the colour of the status bar, so that has to be there already.
    const bar = html.querySelector('meta[name="theme-color"]')!
    expect(bar.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('has the colour of the default theme, like the manifest', () => {
    const block = css.split(`[data-theme='${DEFAULT_THEME}'] {`)[1]
    const background = /--background: (#\w+);/.exec(block)![1]
    expect(meta('theme-color')).toBe(background)
    expect(manifest.theme_color).toBe(background)
  })
})

it('index.css uses the default accent for one that it does not know', () => {
  const root = css.split(':root {')[1].split('}')[0]
  expect(root).toContain(`--primary: var(--ctp-${DEFAULT_ACCENT});`)
})
