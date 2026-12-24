import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function useWide(px: number) {
  const q = `(min-width: ${px}px)`
  const [on, set] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q), f = () => set(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [q])
  return on
}

export const span = (s?: (number | null)[] | null) =>
  !s ? '' : s[0] === s[1] ? String(s[0]) : `${s[0]} to ${s[1] ?? 'now'}`

export const day = (d?: string | null, year = true) => {
  if (!d) return ''
  const x = new Date(d.length === 10 ? d + 'T12:00:00' : d)
  return isNaN(+x) ? '' : x.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) })
}

export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** The arrow is the one on the app icon. */
export function Wordmark() {
  return (
    <h1 className="flex items-center gap-2.5 whitespace-nowrap">
      <svg viewBox="0 0 28 28" className="size-7 shrink-0" aria-hidden><rect width="28" height="28" rx="7" fill="#fff" /><path d="M6 14h15M14.5 7.5 21 14l-6.5 6.5" fill="none" stroke="hsl(var(--brand))" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className="cond text-[25px] sm:text-[27px] font-extrabold leading-none">Coach Carousel</span>
    </h1>
  )
}

const TONE: Record<string, string> = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', info: 'text-info', dim: 'text-muted-foreground' }
export function Dot({ tone, children, className }: { tone: string; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      <i className={cn('size-[7px] shrink-0 rounded-full bg-current', TONE[tone])} />
      {children}
    </span>
  )
}

export function Links({ urls }: { urls?: string[] }) {
  if (!urls?.length) return <span className="text-muted-foreground">None captured</span>
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {urls.map((u, i) => {
        let host = 'Source'
        try { host = new URL(u).hostname.replace(/^www\./, '') } catch { /* keep the fallback */ }
        return <a key={i} className="src" href={u} target="_blank" rel="noopener noreferrer">{host}</a>
      })}
    </span>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-16 text-center">
      <p className="cond text-[26px] font-bold leading-tight">{title}</p>
      {children && <p className="mt-1 text-muted-foreground">{children}</p>}
    </div>
  )
}
