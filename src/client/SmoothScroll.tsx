import Lenis from 'lenis'
import { useEffect, useRef, type ReactNode } from 'react'

export function SmoothScroll({ children, path }: { children: ReactNode; path: string }) {
  const lenisRef = useRef<Lenis | null>(null)
  const rafRef = useRef(0)

  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const lenis = new Lenis({
      duration: 1.8,
      easing: (t) => 1 - Math.pow(1 - t, 4),
      wheelMultiplier: 0.75,
      touchMultiplier: 1.3,
      infinite: false,
      smoothWheel: true,
      prevent: (node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight,
    })
    lenisRef.current = lenis

    function raf(time: number) {
      lenis.raf(time)
      rafRef.current = requestAnimationFrame(raf)
    }
    rafRef.current = requestAnimationFrame(raf)

    return () => {
      cancelAnimationFrame(rafRef.current)
      lenis.destroy()
      lenisRef.current = null
    }
  }, [])

  useEffect(() => {
    if (lenisRef.current) lenisRef.current.scrollTo(0, { immediate: true })
    else scrollTo(0, 0)
  }, [path])

  return <>{children}</>
}
