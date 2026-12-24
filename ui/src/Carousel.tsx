import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, ChevronDown, Download, Ellipsis, Search, Trash2, X } from 'lucide-react'
import { toast, Toaster } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { api } from './api'
import { Dialogs, type Panel } from './Dialogs'
import { day, Dot, Empty, plural, useWide, Wordmark } from './shared'
import { findTeam, levelOf, norm, sameTeam, setTeams, type Team } from './teams'
import { dateOf as when, exportConfirmed, readTracker, trackerSids } from './tracker'
import type { Coach, Move, Sid, SidResult, Source, State } from './types'

const COLOR: Record<string, string> = { Hired: '#6fd39a', Promoted: '#84c5ff', 'Title Change': '#a9b8ff', Interim: '#63d6d6', Fired: '#ff9079', Resigned: '#ffc861', Departed: '#f3a56f', Retired: '#c3ccd8', 'Passed Away': '#e6e1d6' }
/** A move he confirmed counts as confirmed even if only one outlet had it. The export already treats it that way. */
const main = (m: Move) => (m.verified !== false || m.status === 'confirmed') && !m.historical && !m.past
const QUEUES: [string, string, (m: Move) => boolean][] = [
  ['confirmed', 'Confirmed', (m) => main(m) && m.status === 'confirmed'],
  ['new', 'Needs review', (m) => main(m) && m.status === 'new'],
  ['active', 'New and confirmed', (m) => main(m) && m.status !== 'dismissed'],
  ['unverified', 'Single source', (m) => m.verified === false && !m.historical && !m.past && m.status === 'new'],
  ['historical', 'Earlier deaths', (m) => !!m.historical],
  ['past', 'Past seasons', (m) => !!m.past],
  ['dismissed', 'Dismissed', (m) => m.status === 'dismissed'],
  ['all', 'Everything', () => true],
]
const month = (d: string) => new Date(d.slice(0, 7) + '-15T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
const time = (d?: string | null) => (d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
/** Scans run on their own at midnight, 8 AM and 4 PM UTC. */
const nextScan = () => { const d = new Date(); d.setUTCHours(Math.floor(d.getUTCHours() / 8) * 8 + 8, 0, 0, 0); return time(d.toISOString()) }
const oops = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
const sidBusy = (s?: Sid) => !!s && ['queued', 'checking'].includes(s.status) && Date.now() - Date.parse(s.queuedAt || '') < 14 * 60e3

const broken = new Set<string>()
function Logo({ name, size }: { name?: string | null; size: number }) {
  const t = findTeam(name), src = t && (t.dark || t.logo)
  const [, redraw] = useState(0)
  if (src && !broken.has(src)) return <img src={src} alt="" width={size} height={size} loading="lazy" onError={() => { broken.add(src); redraw((n) => n + 1) }} className="shrink-0 object-contain" style={{ width: size, height: size }} />
  const letters = (name || '').replace(/\(.*?\)/g, '').split(/[\s/-]+/).filter((x) => x && !/^(of|the|and|university|college)$/i.test(x)).slice(0, 3).map((x) => x[0]).join('').toUpperCase()
  return <span aria-hidden className="grid shrink-0 place-items-center rounded-sm border bg-secondary font-medium text-muted-foreground" style={{ width: size, height: size, fontSize: size * 0.34 }}>{letters}</span>
}
/** A block in the team's own color, toned down so its logo always reads. */
const teamInk = (name?: string | null) => { const c = findTeam(name)?.color; return c ? `color-mix(in oklab, ${c} 62%, #0b1420)` : 'hsl(var(--secondary))' }
const BLANKSIDE = 'repeating-linear-gradient(115deg, hsl(var(--muted)) 0 7px, hsl(var(--card)) 7px 14px)'
/** Old team on the left, new team on the right, cut on a slant. One block when he stayed put. */
function Swap({ m, size, className }: { m: Move; size: number; className?: string }) {
  const stay = !!m.to_team && !!m.from_team && sameTeam(m.from_team, m.to_team), quiet = m.move_type === 'Passed Away'
  const cut = Math.round(size * 0.24)
  if (stay || (quiet && !m.to_team)) return <span aria-hidden className={cn('grid place-items-center', className)} style={{ background: m.from_team ? teamInk(m.from_team) : BLANKSIDE }}>{m.from_team && <Logo name={m.from_team} size={size} />}</span>
  return (
    <span aria-hidden className={cn('relative grid grid-cols-2 overflow-hidden', className)}>
      <span className="grid place-items-center" style={{ background: m.from_team ? teamInk(m.from_team) : BLANKSIDE, marginRight: -cut, paddingRight: cut, clipPath: `polygon(0 0, 100% 0, calc(100% - ${cut * 2}px) 100%, 0 100%)` }}>{m.from_team && <Logo name={m.from_team} size={size} />}</span>
      <span className="grid place-items-center" style={{ background: m.to_team ? teamInk(m.to_team) : BLANKSIDE, marginLeft: -cut + 2, paddingLeft: cut, clipPath: `polygon(${cut * 2}px 0, 100% 0, 100% 100%, 0 100%)` }}>{m.to_team && <Logo name={m.to_team} size={size} />}</span>
    </span>
  )
}
const outWord = (m: Move) => m.to_team || ({ Retired: 'Retired', 'Passed Away': 'In memoriam', Fired: 'Out', Resigned: 'Out', Departed: 'Out' } as Record<string, string>)[m.move_type] || 'Not known yet'

const BAR = 'h-10 px-3.5 text-white hover:bg-brand-deep hover:text-white data-[state=open]:bg-brand-deep focus-visible:ring-2 focus-visible:ring-white'

export default function Carousel() {
  const [data, setData] = useState<State | null>(null), [error, setError] = useState<string | null>(null), [teamCount, teamsIn] = useState(0)
  const [panel, setPanel] = useState<Panel>(null), [busy, setBusy] = useState<string | null>(null)
  const [queue, setQueue] = useState('confirmed'), [types, setTypes] = useState<Set<string>>(new Set()), [level, setLevel] = useState('all'), [sort, setSort] = useState('new'), [q, setQ] = useState('')
  const [curId, setCur] = useState<string | null>(null), [sheet, setSheet] = useState(false)
  const wide = useWide(1100), search = useRef<HTMLInputElement>(null), listRef = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null), pending = useRef(new Map<string, string>())

  const load = async () => {
    const st = await api<State>('state')
    // A click still on its way to the server must not be undone by a refresh.
    st.moves = st.moves.map((m) => (pending.current.has(m.id) ? { ...m, status: pending.current.get(m.id)! } : m))
    setData(st); setError(null)
    return st
  }
  useEffect(() => {
    load().catch((e) => setError(e.message))
    api<{ teams: Team[] }>('teams').then((t) => { setTeams(t.teams); teamsIn(t.teams.length) }).catch(() => { /* initials stand in for logos */ })
  }, [])

  const scanning = !!data?.meta.scanning, checking = !!data?.sids.some(sidBusy), scanMark = useRef({ last: '', at: 0 })
  useEffect(() => {
    if (!scanning && busy !== 'scan') return
    const t = setInterval(() => load().then((st) => {
      if (st.meta.scanning) return
      const finished = scanning || st.meta.lastScan?.startedAt !== scanMark.current.last
      if (finished) toast(`Scan finished. ${plural(st.meta.lastScan?.newMoves || 0, 'new move')}.`)
      // A scan takes a few seconds to show up. Stop waiting if it never does.
      if (finished || Date.now() - scanMark.current.at > 60e3) setBusy(null)
    }).catch(() => {}), 5000)
    return () => clearInterval(t)
  }, [scanning, busy])
  useEffect(() => {
    if (!checking) return
    const t = setInterval(() => api<{ sids: Sid[] }>('sid').then(({ sids }) => setData((d) => d && { ...d, sids })).catch(() => {}), 5000)
    return () => clearInterval(t)
  }, [checking])

  const moves = useMemo(() => data?.moves || [], [data])
  const byRow = useMemo(() => new Map((data?.roster.coaches || []).map((c) => [c.row, c])), [data?.roster])
  const base = useMemo(() => {
    const words = norm(q).trim().split(' ').filter(Boolean), f = QUEUES.find(([k]) => k === queue)![2]
    return moves.filter((m) => {
      if (words.length) {
        if (/^\d+$/.test(q.trim())) return String(m.row) === q.trim()
        const hay = norm([m.coach_name, m.from_team, m.to_team, m.from_title, m.to_title, m.summary, m.move_type].join(' '))
        if (!words.every((w) => hay.includes(' ' + w))) return false
      } else if (!f(m)) return false
      return level === 'all' || levelOf(m) === level
    })
  }, [moves, queue, q, level, teamCount])
  const list = useMemo(() => {
    const l = base.filter((m) => !types.size || types.has(m.move_type))
    const last = (m: Move) => m.coach_name.split(' ').slice(-1)[0] + m.coach_name
    return l.sort((a, b) => sort === 'name' ? last(a).localeCompare(last(b)) : sort === 'row' ? (a.row ?? 1e9) - (b.row ?? 1e9) : sort === 'team' ? (a.to_team || '~').localeCompare(b.to_team || '~') : sort === 'from' ? (a.from_team || '~').localeCompare(b.from_team || '~') : sort === 'title' ? (a.to_title || a.from_title || '~').localeCompare(b.to_title || b.from_title || '~') : (sort === 'old' ? 1 : -1) * when(a).localeCompare(when(b)) || b.found_at.localeCompare(a.found_at))
  }, [base, types, sort])
  const kinds = useMemo(() => (data?.moveTypes || []).map((t) => [t, base.filter((m) => m.move_type === t).length] as [string, number]).filter(([t, n]) => n || types.has(t)), [data?.moveTypes, base, types])
  const at = Math.max(0, list.findIndex((m) => m.id === curId)), cur = list[at]

  const go = (d: number) => { const m = list[Math.min(list.length - 1, Math.max(0, at + d))]; if (m) { setCur(m.id); listRef.current?.querySelector(`[data-id="${m.id}"]`)?.scrollIntoView({ block: 'nearest' }) } }
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (pending.current.size) e.preventDefault() }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f) }, [])
  const setStatus = (id: string, status: string) => setData((d) => d && { ...d, moves: d.moves.map((x) => (x.id === id ? { ...x, status } : x)) })
  const saveStatus = async (m: Move, status: string, back: string) => {
    pending.current.set(m.id, status); setStatus(m.id, status)
    try { await api('moves/' + m.id, 'PATCH', { status }) } catch (e) {
      if (pending.current.get(m.id) === status) { setStatus(m.id, back); toast.error(`${m.coach_name} wasn’t updated.`, { description: e instanceof Error ? e.message : undefined }) }
    }
    if (pending.current.get(m.id) === status) pending.current.delete(m.id)
  }
  const step = () => { const next = list[at + 1] || list[at - 1]; if (next) setCur(next.id); else setSheet(false) }
  const act = (m: Move, status: string) => {
    const before = m.status
    const leaves = !q && !QUEUES.find(([k]) => k === queue)![2]({ ...m, status })
    if (leaves || queue === 'new') step()
    saveStatus(m, status, before)
    toast(`${m.coach_name} ${status === 'new' ? 'moved back to review' : status}.`, { action: { label: 'Undo', onClick: () => { saveStatus(m, before, status); setCur(m.id) } } })
  }
  const remove = async (m: Move) => {
    try { await api('moves/' + m.id, 'DELETE'); step(); setData((d) => d && { ...d, moves: d.moves.filter((x) => x.id !== m.id) }); setPanel(null); toast(`${m.coach_name}’s move was deleted.`) } catch (e) { oops(e) }
  }
  const scan = async () => {
    setBusy('scan'); scanMark.current = { last: data?.meta.lastScan?.startedAt || '', at: Date.now() }
    try {
      const x = await api<{ ok: boolean; message: string }>('scan', 'POST')
      toast(x.ok ? 'Scan started. New moves show up here as they’re found.' : x.message)
      if (!x.ok) setBusy(null)
    } catch (e) { setBusy(null); oops(e) }
  }
  const checkSid = async (m: Move) => {
    try { const { sid } = await api<{ sid: Sid }>('sid', 'POST', { id: m.id }); setData((d) => d && { ...d, sids: [...d.sids.filter((x) => x.key !== sid.key), sid] }) } catch (e) { oops(e) }
  }
  const upload = async (f?: File) => {
    if (!f) return
    setBusy('upload')
    try {
      const { coaches, keepSids } = await readTracker(f)
      const x = await api<{ count: number; moved?: number; lost?: string[] }>('roster', 'POST', { fileName: f.name, coaches })
      keepSids()
      await load()
      toast.success(`Tracker updated with ${x.count.toLocaleString()} coaches.`, { duration: 15000, description: [x.moved && `${plural(x.moved, 'card')} followed their coach to a new row.`, x.lost?.length && `These coaches have cards but aren’t in this file, so their cards are kept without a row: ${x.lost.slice(0, 8).join(', ')}${x.lost.length > 8 ? ` and ${x.lost.length - 8} more` : ''}.`].filter(Boolean).join(' ') || undefined })
    } catch (e) { oops(e) }
    setBusy(null)
  }
  const doExport = async () => {
    try { const n = await exportConfirmed(moves, byRow); toast(n ? `Exported ${plural(n, 'confirmed move')}.` : 'Nothing to export yet. Confirm the moves you’ve checked, then export again.') } catch (e) { toast.error('The export didn’t work.', { description: e instanceof Error ? e.message : undefined }) }
  }
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || e.metaKey || e.ctrlKey || e.altKey) return
    if (document.querySelector('[role=listbox]') || panel) return
    const k = e.key.toLowerCase()
    if (k === '/') { e.preventDefault(); search.current?.focus() }
    else if (k === 'j' || k === 'arrowdown') { e.preventDefault(); go(1) }
    else if (k === 'k' || k === 'arrowup') { e.preventDefault(); go(-1) }
    else if (cur && k === 'c' && cur.status !== 'confirmed') act(cur, 'confirmed')
    else if (cur && k === 'd' && cur.status !== 'dismissed') act(cur, 'dismissed')
  }
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [])

  if (error && !data) return <Empty title="Couldn’t load the moves">{error}. Reload the page to try again.</Empty>
  const plain = !q && !types.size && level === 'all'
  const pickType = (t: string) => setTypes((s) => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })
  const detail = cur && data ? <Detail m={cur} data={data} tracker={cur.row ? byRow.get(cur.row) : undefined} act={act} ask={() => setPanel({ kind: 'delete', move: cur })} checkSid={checkSid} go={(id) => { setCur(id); setQ(cur.coach_name); }} /> : null

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2.5 bg-brand px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white sm:gap-x-6 lg:flex-nowrap lg:px-6">
        <Wordmark />
        <div className="relative order-last min-w-0 flex-1 basis-full lg:order-none lg:max-w-[480px] lg:basis-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-white/80" />
          <Input ref={search} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setQ(''), search.current?.blur())} placeholder="Search every move by coach, team or title" aria-label="Search every move" className="h-10 border-transparent bg-brand-deep pl-9 text-base text-white shadow-none placeholder:text-white/80 focus-visible:ring-2 focus-visible:ring-white md:text-[15px]" />
          {q && <button aria-label="Clear search" onClick={() => setQ('')} className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center text-white"><X className="size-4" /></button>}
        </div>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <button onClick={() => setPanel({ kind: 'log' })} title="Scan history and sources" className="mr-3 hidden text-right text-[13px] leading-tight text-white/90 hover:text-white hover:underline focus-visible:outline-white xl:block">
            {scanning ? <>Scanning<br />{data?.meta.scanning?.stage}</> : data && <>{data.meta.lastScan ? `Scanned ${time(data.meta.lastScan.finishedAt || data.meta.lastScan.startedAt)}` : 'No scans yet'}<br />Next one {nextScan()}</>}
          </button>
          <input ref={file} type="file" accept=".xlsx,.xlsm,.xls" hidden aria-label="Tracker file" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" aria-label="Tools" className={cn(BAR, 'px-2.5 sm:px-3')}><Ellipsis className="sm:hidden" /><span className="hidden sm:inline">{busy === 'upload' ? 'Reading…' : 'Tools'}</span><ChevronDown className="hidden sm:block" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[230px]">
              <DropdownMenuItem onSelect={() => setPanel({ kind: 'add' })}>Log a move</DropdownMenuItem>
              <DropdownMenuItem onSelect={doExport}>Export confirmed</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => file.current?.click()}>Upload tracker</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPanel({ kind: 'log' })}>Scan history and sources</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="ghost" className={cn(BAR, 'hidden sm:inline-flex')} onClick={() => setPanel({ kind: 'add' })}>Log a move</Button>
          <Button className="h-10 px-3 font-bold focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand sm:px-4" disabled={!data || scanning || busy === 'scan'} onClick={scan}>{scanning || busy === 'scan' ? 'Scanning…' : 'Scan now'}</Button>
        </div>
      </header>
      {data?.hasKey === false && <p className="border-b border-l-2 border-l-warn bg-card px-4 py-2.5">Scans can’t read articles yet. Add BTG_CAROUSEL_ANTHROPIC_API_KEY to the site’s environment variables in Netlify, then redeploy.</p>}

      <nav aria-label="Lists" className="flex shrink-0 gap-1 overflow-x-auto bg-card px-2 [scrollbar-width:none] lg:px-4">
        {QUEUES.map(([k, l, f]) => {
          const n = moves.filter(f).length, on = !q && queue === k
          if (k === 'past' && !n && !on) return null
          return (
            <button key={k} aria-current={on ? 'page' : undefined} onClick={() => { setQueue(k); setQ(''); setCur(null) }}
              className={cn('flex h-12 shrink-0 items-center gap-2 border-b-[3px] border-transparent px-2.5 pt-[3px] text-[15px] text-muted-foreground hover:text-foreground focus-visible:-outline-offset-2', on && 'border-white font-semibold text-foreground')}>
              {l}<span className={cn('rounded-full px-2 text-[13px] leading-5 tabular-nums', k === 'new' && n ? 'bg-brand font-semibold text-white' : on ? 'bg-white font-semibold text-primary-foreground' : 'bg-secondary')}>{n}</span>
            </button>
          )
        })}
      </nav>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2.5 lg:gap-2 lg:px-6">
        {wide ? kinds.map(([t, n]) => (
          <button key={t} aria-pressed={types.has(t)} onClick={() => pickType(t)} className={cn('flex h-8 items-center gap-1.5 rounded-full border px-3 text-[14px] hover:bg-accent', types.has(t) && 'border-white bg-white font-medium text-primary-foreground hover:bg-white')}>
            <i className="size-2 rounded-full" style={{ background: types.has(t) ? 'currentColor' : COLOR[t] }} />{t}<span className={cn('tabular-nums', types.has(t) ? 'opacity-75' : 'text-muted-foreground')}>{n}</span>
          </button>
        )) : <Pick label="Type of move" value={[...types][0] || 'all'} set={(v) => setTypes(v === 'all' ? new Set() : new Set([v]))} items={[['all', 'Every type'], ...(data?.moveTypes || []).map((t) => [t, t] as [string, string])]} />}
        {wide && types.size > 0 && <button className="px-1 text-[14px] underline underline-offset-4" onClick={() => setTypes(new Set())}>Clear</button>}
        {q && <span className="order-last basis-full text-[14px] text-muted-foreground lg:order-none lg:ml-2 lg:basis-auto">{plural(list.length, 'result')} from every list</span>}
        <span className="contents lg:ml-auto lg:flex lg:items-center lg:gap-2">
          <Pick label="Level" value={level} set={setLevel} items={[['all', 'All levels'], ['NFL', 'NFL'], ['FBS', 'FBS'], ['FCS', 'FCS'], ['Other', 'Other levels']]} />
          <Pick label="Sort" value={sort} set={setSort} items={[['new', 'Newest first'], ['old', 'Oldest first'], ['name', 'Coach A to Z'], ['team', 'New team A to Z'], ['from', 'Old team A to Z'], ['title', 'New title A to Z'], ['row', 'Tracker row']]} />
          {!q && queue === 'confirmed' && list.length > 0 && <Button variant="outline" className="hidden h-9 bg-transparent lg:inline-flex" onClick={doExport}><Download />Export confirmed</Button>}
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <section className="flex min-w-0 flex-1 flex-col">
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-6">
            {!data ? <Empty title="Loading moves…" /> : !list.length ? <Empty title={!plain ? 'No moves match' : queue === 'new' ? 'You’re all caught up' : queue === 'confirmed' ? 'Nothing confirmed yet' : 'Nothing here right now'}>{!plain ? 'Try another list or clear the filters.' : queue === 'new' ? 'New moves land here after each scan.' : queue === 'confirmed' ? 'Open Needs review and confirm the moves that check out.' : ''}</Empty> : list.map((m, i) => {
              const head = (sort === 'new' || sort === 'old') && (i === 0 || when(list[i - 1]).slice(0, 7) !== when(m).slice(0, 7))
              const on = wide && m === cur
              return (
                <div key={m.id} className="px-4 lg:px-6">
                  {head && <h2 className="cond sticky top-0 z-10 mb-0.5 bg-background pb-1.5 pt-4 text-[17px] font-bold">{month(when(m))}</h2>}
                  <button data-id={m.id} aria-current={on} onClick={() => { setCur(m.id); if (!wide) setSheet(true) }}
                    className={cn('mb-1.5 grid w-full grid-cols-[112px_minmax(0,1fr)] items-stretch overflow-hidden rounded bg-card text-left hover:bg-accent sm:grid-cols-[148px_minmax(0,1fr)_auto]', on && 'bg-accent shadow-[0_0_0_2px_#fff]')}>
                    <Swap m={m} size={wide ? 40 : 34} className="min-h-[66px]" />
                    <span className="min-w-0 self-center px-3.5 py-2">
                      <span className="cond block truncate text-[21px] font-bold leading-tight">{m.coach_name}</span>
                      <span className="block truncate text-[14px] text-muted-foreground">{m.to_team ? [m.to_team, m.to_title].filter(Boolean).join(', ') : ['From ' + (m.from_team || 'an unknown team'), m.from_title].filter(Boolean).join(', ')}</span>
                      <span className="block text-[14px] text-muted-foreground sm:hidden"><span className="font-semibold" style={{ color: COLOR[m.move_type] }}>{m.move_type}</span>, {day(when(m), false)}</span>
                    </span>
                    <span className="hidden self-center pr-4 text-right text-[14px] sm:block"><span className="block font-semibold" style={{ color: COLOR[m.move_type] }}>{m.move_type}</span><span className="block text-[13px] text-muted-foreground">{day(when(m), false)}, {m.verified === false ? 'single source' : m.certainty === 'official' ? 'official' : 'reported'}</span></span>
                  </button>
                </div>
              )
            })}
          </div>
        </section>

        {wide ? <aside className="w-[clamp(400px,37vw,580px)] shrink-0 bg-card">{detail}</aside> : (
          <Sheet open={sheet && !!cur} onOpenChange={setSheet}><SheetContent side="bottom" className="h-[92dvh] overflow-hidden rounded-t-lg border-0 bg-card p-0"><SheetTitle className="sr-only">{cur?.coach_name}</SheetTitle><SheetDescription className="sr-only">Move details</SheetDescription>{detail}</SheetContent></Sheet>
        )}
      </div>
      {data && <Dialogs panel={panel} close={() => setPanel(null)} data={data} remove={remove} saved={async (m) => { setPanel(null); await load(); setQueue('confirmed'); setTypes(new Set()); setLevel('all'); setQ(''); setCur(m.id); if (!wide) setSheet(true) }} />}
      <Toaster theme="dark" position={wide ? 'bottom-left' : 'top-center'} />
    </div>
  )
}

function Pick({ label, value, set, items }: { label: string; value: string; set: (v: string) => void; items: [string, string][] }) {
  return <Select value={value} onValueChange={set}><SelectTrigger aria-label={label} className="h-9 w-auto gap-1.5 px-2.5 text-[14px] lg:px-3"><SelectValue /></SelectTrigger><SelectContent>{items.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
}

function Detail({ m, data, tracker: c, act, ask, checkSid, go }: { m: Move; data: State; tracker?: Coach; act: (m: Move, s: string) => void; ask: () => void; checkSid: (m: Move) => void; go: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { setAll(false); box.current?.scrollTo(0, 0) }, [m.id])
  const srcs = [...(m.sources || [])].sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')))
  const total = Math.max(m.source_count || 0, srcs.length)
  const others = data.moves.filter((x) => x !== m && (m.row ? x.row === m.row : x.coach_name === m.coach_name)).sort((a, b) => when(b).localeCompare(when(a)))
  const sid = m.to_team ? data.sids.find((s) => sameTeam(s.team, m.to_team)) : undefined
  const side = (team?: string | null, title?: string | null, word?: string) => <div className="min-w-0"><p className="text-[16px] font-semibold leading-tight">{team || word}</p><p className="mt-0.5 text-[14px] leading-snug text-muted-foreground">{title}</p></div>
  const stay = !!m.to_team && !!m.from_team && sameTeam(m.from_team, m.to_team), alone = m.move_type === 'Passed Away' && !m.to_team
  return (
    <div className="flex h-full flex-col">
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        {m.from_team || m.to_team ? <Swap m={m} size={92} className="h-[136px] w-full" /> : <div className="h-6 lg:hidden" />}
        <div className="p-5 lg:px-6">
        <p className="text-[14px]"><span className="font-semibold" style={{ color: COLOR[m.move_type] }}>{m.move_type}</span><span className="text-muted-foreground">, {m.certainty === 'official' ? 'official' : 'reported'} {day(when(m))}</span></p>
        <h2 className="cond mt-1 text-[42px] font-extrabold leading-[.95]">{m.coach_name}</h2>
        <div className={cn('mt-4 grid gap-3', !alone && 'grid-cols-[minmax(0,1fr)_20px_minmax(0,1fr)]')}>
          {side(m.from_team, m.from_title, 'Old team unknown')}
          {!alone && <><ArrowRight className="mt-0.5 size-5" style={{ color: COLOR[m.move_type] }} />{side(stay ? 'Same team' : m.to_team, m.to_title, outWord(m))}</>}
        </div>
        {m.summary && <p className="mt-5 text-[16px]">{m.summary}</p>}

        <Part title="Sources" note={plural(total, 'source')}>
          {(all ? srcs : srcs.slice(0, 3)).map((s: Source, i) => (
            <a key={i} href={s.url} target="_blank" rel="noopener noreferrer" className="group block py-1.5"><span className="block leading-snug group-hover:underline">{s.title || s.url}</span><span className="text-[13px] text-info">{s.source || 'Source'}{s.date && `, ${day(s.date, false)}`}</span></a>
          ))}
          {!srcs.length && <p className="text-muted-foreground">No source link.</p>}
          {all && total > srcs.length && <p className="text-[13px] text-muted-foreground">Showing the first {srcs.length} of {total}.</p>}
          {srcs.length > 3 && <button className="mt-1 text-[14px] font-medium underline underline-offset-4" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${srcs.length - 3} more`}</button>}
        </Part>

        {m.origin === 'scan' && m.match_reason && <Part title="Is this the right coach?" note={<Dot tone={({ high: 'good', medium: 'warn', low: 'bad' } as Record<string, string>)[m.match_confidence || ''] || 'dim'}>{(m.match_confidence || '').replace(/^./, (x) => x.toUpperCase())} match</Dot>}><p className="text-muted-foreground">{m.match_reason}</p></Part>}

        <Part title="Your tracker" note={m.row ? `Row ${m.row}` : 'Not linked to a row'}>
          {c && <dl className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-1">{([['Listed at', c.current || 'None'], ['Title', c.title], ['Colleges', c.colleges], ['NFL', c.nflTeams], ['Years', c.years], ['Alma mater', c.alma]] as [string, string?][]).filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>}
        </Part>

        {others.length > 0 && <Part title="His other moves" note={plural(others.length, 'move')}>
          {others.map((x) => <button key={x.id} onClick={() => go(x.id)} className="group block w-full py-1 text-left"><span className="font-medium group-hover:underline" style={{ color: COLOR[x.move_type] }}>{x.move_type}</span><span className="text-muted-foreground">, {day(when(x))}{x.status === 'dismissed' && ', dismissed'}</span><span className="block text-[14px]">{[x.from_team && `From ${x.from_team}`, x.to_team && `to ${x.to_team}`, x.to_title && `(${x.to_title})`].filter(Boolean).join(' ')}</span></button>)}
        </Part>}

        {m.to_team && <Part title={`SID at ${m.to_team}`} note={<Button variant="outline" size="sm" className="h-8" disabled={sidBusy(sid)} onClick={() => checkSid(m)}>{sidBusy(sid) ? 'Checking…' : 'Re-check SID'}</Button>}>
          <SidInfo sid={sid} team={m.to_team} />
        </Part>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t bg-card p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
        {m.status !== 'confirmed' ? <Button className="h-11 flex-1 font-semibold" onClick={() => act(m, 'confirmed')}><Check />Confirm<Key>C</Key></Button> : <span className="flex-1 px-2"><Dot tone="good">Confirmed</Dot></span>}
        {m.status !== 'dismissed' ? <Button variant="outline" className="h-11 flex-1" onClick={() => act(m, 'dismissed')}><X />Dismiss<Key>D</Key></Button> : <Button variant="outline" className="h-11 flex-1" onClick={() => act(m, 'new')}>Restore</Button>}
        <Button variant="outline" size="icon" className="size-11" aria-label="Delete this move" title="Delete this move" onClick={ask}><Trash2 /></Button>
      </div>
    </div>
  )
}
function SidInfo({ sid, team }: { sid?: Sid; team: string }) {
  const x: SidResult | undefined = sid?.status === 'done' && sid.contacts ? (sid as SidResult) : sid?.last
  const old = trackerSids(team), mine = old.map((e) => e.toLowerCase()), found = (x?.contacts || []).map((p) => p.email?.toLowerCase()).filter(Boolean) as string[]
  return (
    <>
      {x ? x.contacts.map((p, i) => (
        <div key={i} className="py-1"><span className="font-medium">{p.name}</span>{p.role === 'backup' && ' (backup)'}<span className="block text-[14px] text-muted-foreground">{p.title}</span>
          <span className="flex flex-wrap gap-x-3 text-[14px]">{p.email ? <a className="src" href={`mailto:${p.email}`}>{p.email}</a> : <span className="text-muted-foreground">Email not published</span>}{p.source_url && <a className="src" href={p.source_url} target="_blank" rel="noopener noreferrer">Source</a>}{p.email && mine.includes(p.email.toLowerCase()) && <Dot tone="good">Matches your tracker</Dot>}</span></div>
      )) : sid?.status !== 'failed' && !sidBusy(sid) && <p className="text-muted-foreground">Not checked yet.</p>}
      {x && !x.contacts.length && <p className="text-muted-foreground">No football contact found.</p>}
      {old.length > 0 && found.length > 0 && !found.some((e) => mine.includes(e)) && <p className="mt-1"><Dot tone="warn">Your tracker has {old.join(', ')}</Dot></p>}
      {x?.note && <p className="mt-1 text-[14px] text-muted-foreground">{x.note}</p>}
      {x?.checkedAt && <p className="mt-1 text-[13px] text-muted-foreground">Checked {day(x.checkedAt)}{x.confidence && `, ${x.confidence} confidence`}</p>}
      {sid?.status === 'failed' && <p className="mt-1"><Dot tone="bad">The last check didn’t finish</Dot><span className="block text-[14px] text-muted-foreground">{sid.error}</span></p>}
    </>
  )
}
const Key = ({ children }: { children: ReactNode }) => <kbd className="ml-1 hidden rounded-sm border border-current/40 px-1.5 font-sans text-[12px] leading-[18px] opacity-70 lg:inline">{children}</kbd>
function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section className="mt-5 border-t pt-4"><div className="mb-1.5 flex items-center justify-between gap-3"><h3 className="text-[16px] font-semibold">{title}</h3><span className="text-[13px] text-muted-foreground">{note}</span></div>{children}</section>
}
