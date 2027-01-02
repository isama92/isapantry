import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

/** For a link to a page that uses `useGoBack`. */
export const CAME_FROM_HERE = { back: true }

/**
 * Leaves a page for the one it belongs to. With the back of the browser when somebody came from
 * there, or that page would be in the history twice.
 */
export function useGoBack(to: string) {
  const navigate = useNavigate()
  const { state } = useLocation() as { state: Partial<typeof CAME_FROM_HERE> | null }
  // An answer can arrive after somebody left. One more step back would then take them too far.
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  return () => {
    if (!here.current) return
    here.current = false
    void (state?.back ? navigate(-1) : navigate(to, { replace: true }))
  }
}
