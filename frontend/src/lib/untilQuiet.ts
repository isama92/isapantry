const PAUSE_MS = 1000
const CHECK_MS = 250

let touched: EventTarget | null = null
let lastMoved = -Infinity

function onTouch(event: TouchEvent) {
  touched = event.touches[0]?.target ?? null
  lastMoved = performance.now()
}
for (const type of ['touchstart', 'touchend', 'touchcancel'] as const)
  document.addEventListener(type, onTouch, { passive: true })
// It goes on for a while after the finger has left.
document.addEventListener('scroll', () => (lastMoved = performance.now()), { passive: true })

const isQuiet = () =>
  // The end of a touch never arrives when its element is gone by then.
  !(touched instanceof Node && touched.isConnected) &&
  performance.now() - lastMoved >= PAUSE_MS &&
  !document.querySelector('[role="alertdialog"]')

/**
 * Waits until nobody touches the page or scrolls, and no question is open. Otherwise a row could move
 * away right under a finger, or be gone when the question about it closes.
 */
export async function untilQuiet(): Promise<void> {
  while (!isQuiet()) await new Promise((resolve) => setTimeout(resolve, CHECK_MS))
}
