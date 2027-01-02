import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCENTS, THEMES } from './themes'

const css = readFileSync('src/index.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The custom properties of every block with exactly this selector, in the order of the file. */
function declarations(selector: string): [string, string][] {
  return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .filter(([, name]) => name.trim() === selector)
    .flatMap(([, , body]) => [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)])
    .map(([, name, value]) => [name, value.trim()])
}

type Rgb = number[]

function palette(theme: string, accent: string) {
  const values = new Map([
    ...declarations(':root'),
    ...declarations(`[data-theme='${theme}']`),
    ...declarations(`[data-accent='${accent}']`),
  ])
  function color(value: string): Rgb {
    const hex = /^#([0-9a-f]{6})$/i.exec(value)
    if (hex) return [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16) / 255)
    const reference = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value)
    if (reference) return color(values.get(reference[1]) ?? reference[2] ?? '')
    const mix = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(value)
    if (mix) {
      const [one, other, share] = [color(mix[1]), color(mix[3]), Number(mix[2]) / 100]
      return one.map((channel, i) => channel * share + other[i] * (1 - share))
    }
    throw new Error(`cannot read the colour "${value}"`)
  }
  return (name: string) => color(`var(--${name})`)
}

function luminance(color: Rgb) {
  const [red, green, blue] = color.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(one: Rgb, other: Rgb) {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}

// WCAG 2.1 AA.
const TEXT = 4.5
const ICONS_AND_LINES = 3
const PAIRS: [front: string, back: string, minimum: number][] = [
  ...['background', 'card', 'popover', 'muted'].flatMap((back): typeof PAIRS => [
    ['foreground', back, TEXT],
    ['muted-foreground', back, TEXT],
    ['destructive', back, TEXT],
    ['primary-strong', back, TEXT],
    ['input', back, ICONS_AND_LINES],
    ['ring', back, ICONS_AND_LINES],
  ]),
  ['primary-foreground', 'primary', TEXT],
  ['secondary-foreground', 'secondary', TEXT],
  ['foreground', 'primary-tint', TEXT],
  ['primary-strong', 'primary-tint', ICONS_AND_LINES],
]

describe('the calculation', () => {
  it('knows black on white', () => {
    expect(contrast([0, 0, 0], [1, 1, 1])).toBeCloseTo(21)
  })

  it('reads the accent from the stylesheet', () => {
    // Peach of Latte, #fe640b.
    expect(palette('latte', 'peach')('primary').map((c) => Math.round(c * 255))).toEqual([
      254, 100, 11,
    ])
  })
})

describe.each(THEMES.map(({ id }) => id))('%s', (theme) => {
  it.each(ACCENTS)('is readable with %s', (accent) => {
    const color = palette(theme, accent)
    const tooLow = PAIRS.map(([front, back, minimum]) => ({
      pair: `${front} on ${back}`,
      ratio: contrast(color(front), color(back)),
      minimum,
    })).filter(({ ratio, minimum }) => ratio < minimum)
    expect(tooLow).toEqual([])
  })

  it('gives every accent its own colour', () => {
    const colors = ACCENTS.map((accent) => String(palette(theme, accent)('primary')))
    expect(new Set(colors).size).toBe(ACCENTS.length)
  })
})
