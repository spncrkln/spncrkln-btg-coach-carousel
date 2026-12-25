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

export const day = (d?: string | null, year = true) => {
  if (!d) return ''
  const x = new Date(d.length === 10 ? d + 'T12:00:00' : d)
  return isNaN(+x) ? '' : x.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) })
}

export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`

const TONE: Record<string, string> = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', info: 'text-info', dim: 'text-muted-foreground' }
export function Dot({ tone, children, className }: { tone: string; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      <i className={cn('size-[7px] shrink-0 rounded-full bg-current', TONE[tone])} />
      {children}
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
