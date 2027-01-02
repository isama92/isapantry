import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'

/** How far down somebody was on a page in the history, and which link they opened from there. */
const places = new Map<string, { top: number; opened: string | null; nth: number }>()

/** A list can have several links to the same page. */
const linksTo = (href: string | null) =>
  [...document.querySelectorAll<HTMLElement>('main a')].filter(
    (link) => link.getAttribute('href') === href,
  )

/**
 * For a list: back where somebody was when they come back to it, and with the focus on the row that
 * they opened. The browser cannot do that by itself, because the rows are not there yet at that
 * moment. `ready` says when they are.
 */
export function useKeepPlace(ready: boolean) {
  const { key } = useLocation()
  const isBack = useNavigationType() === 'POP'
  const settled = useRef(false)

  useLayoutEffect(() => {
    if (!ready || settled.current) return
    settled.current = true
    const place = isBack && places.get(key)
    if (!place) return
    window.scrollTo(0, place.top)
    const links = linksTo(place.opened)
    const link = links[place.nth] ?? links[0]
    link?.focus({ preventScroll: true })
  }, [ready, isBack, key])

  useLayoutEffect(
    () => () => {
      // Without rows there is no place, and the one from before still counts.
      if (!settled.current) return
      const link = document.activeElement?.closest<HTMLElement>('main a')
      const opened = link?.getAttribute('href') ?? null
      const nth = link ? linksTo(opened).indexOf(link) : 0
      places.set(key, { top: window.scrollY, opened, nth })
    },
    [key],
  )
}

/** Otherwise a page that is opened from far down in a list starts somewhere in its middle. */
export function useStartAtTop() {
  const { key, pathname, state } = useLocation() as {
    key: string
    pathname: string
    state: unknown
  }
  const isBack = useNavigationType() === 'POP'
  const previous = useRef({ key, pathname })
  useEffect(() => {
    const { current } = previous
    previous.current = { key, pathname }
    // The same page only starts over without a state, such as after a tap on its own tab.
    if (current.key === key || (current.pathname === pathname && state)) return
    if (!isBack) window.scrollTo(0, 0)
  }, [key, pathname, state, isBack])
}
