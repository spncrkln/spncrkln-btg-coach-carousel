import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, ChevronDown, Search, Trash2, X } from 'lucide-react'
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

const COLOR: Record<string, string> = { Hired: '#93c07a', Promoted: '#8bb3d6', 'Title Change': '#8bb3d6', Interim: '#7fbdbd', Fired: '#dd7c6c', Resigned: '#d9a95a', Departed: '#c79a73', Retired: '#a9adb0', 'Passed Away': '#d8d3c8' }
const main = (m: Move) => m.verified !== false && !m.historical && !m.past
const QUEUES: [string, string, (m: Move) => boolean][] = [
  ['confirmed', 'Confirmed', (m) => main(m) && m.status === 'confirmed'],
  ['new', 'Needs review', (m) => main(m) && m.status === 'new'],
  ['active', 'New and confirmed', (m) => main(m) && m.status !== 'dismissed'],
  ['unverified', 'Single source', (m) => m.verified === false && !m.historical && !m.past && m.status !== 'dismissed'],
  ['historical', 'Earlier deaths', (m) => !!m.historical],
  ['past', 'Past seasons', (m) => !!m.past],
  ['dismissed', 'Dismissed', (m) => m.status === 'dismissed'],
  ['all', 'Everything', () => true],
]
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
const outWord = (m: Move) => m.to_team || ({ Retired: 'Retired', 'Passed Away': 'In memoriam', Fired: 'Out', Resigned: 'Out', Departed: 'Out' } as Record<string, string>)[m.move_type] || 'Not known yet'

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
  const pickType = (t: string) => setTypes((s) => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })
  const detail = cur && data ? <Detail m={cur} data={data} tracker={cur.row ? byRow.get(cur.row) : undefined} act={act} ask={() => setPanel({ kind: 'delete', move: cur })} checkSid={checkSid} go={(id) => { setCur(id); setQ(cur.coach_name); }} /> : null

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-3 border-b px-4 py-3 sm:gap-x-5 lg:flex-nowrap">
        <div className="xl:w-[200px]"><Wordmark a="Coach" b="Carousel" /></div>
        <div className="relative order-last min-w-0 flex-1 basis-full lg:order-none lg:max-w-[520px] lg:basis-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={search} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setQ(''), search.current?.blur())} placeholder="Search all moves by coach, team, title or row" aria-label="Search all moves" className="h-10 bg-card pl-9 text-base" />
          {q && <button aria-label="Clear search" onClick={() => setQ('')} className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center text-muted-foreground hover:text-foreground"><X className="size-4" /></button>}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setPanel({ kind: 'log' })} title="Scan history and sources" className="mr-2 hidden text-right text-[13px] leading-tight text-muted-foreground hover:text-foreground xl:block">
            {scanning ? <><Dot tone="warn">Scanning</Dot><br />{data?.meta.scanning?.stage}</> : data && <>{data.meta.lastScan ? `Scanned ${time(data.meta.lastScan.finishedAt || data.meta.lastScan.startedAt)}` : 'No scans yet'}<br />Next one {nextScan()}</>}
          </button>
          <input ref={file} type="file" accept=".xlsx,.xlsm,.xls" hidden aria-label="Tracker file" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" className="h-10 px-3">{busy === 'upload' ? 'Reading…' : 'Tools'}<ChevronDown /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[230px]">
              <DropdownMenuItem onSelect={() => setPanel({ kind: 'add' })}>Log a move</DropdownMenuItem>
              <DropdownMenuItem onSelect={doExport}>Export confirmed</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => file.current?.click()}>Upload tracker</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPanel({ kind: 'log' })}>Scan history and sources</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" className="hidden h-10 px-3 md:inline-flex" onClick={doExport}>Export confirmed</Button>
          <Button variant="outline" className="hidden h-10 px-3 sm:inline-flex" onClick={() => setPanel({ kind: 'add' })}>Log a move</Button>
          <Button className="h-10 px-3 font-semibold sm:px-4" disabled={!data || scanning || busy === 'scan'} onClick={scan}>{scanning || busy === 'scan' ? 'Scanning…' : 'Scan now'}</Button>
        </div>
      </header>
      {data?.hasKey === false && <p className="border-b border-l-2 border-l-warn bg-card px-4 py-2.5">Scans can’t read articles yet. Add BTG_CAROUSEL_ANTHROPIC_API_KEY to the site’s environment variables in Netlify, then redeploy.</p>}

      <div className="flex min-h-0 flex-1">
        {wide && (
          <aside className="w-[216px] shrink-0 overflow-y-auto border-r py-3 text-[14.5px]">
            <Group title="Queue">{QUEUES.map(([k, l, f]) => <Side key={k} on={!q && queue === k} n={moves.filter(f).length} onClick={() => { setQueue(k); setQ(''); setCur(null) }}>{l}</Side>)}</Group>
            <Group title="Type of move" clear={types.size ? () => setTypes(new Set()) : undefined}>
              {(data?.moveTypes || []).map((t) => <Side key={t} on={types.has(t)} n={base.filter((m) => m.move_type === t).length} onClick={() => pickType(t)}><i className="mr-2 inline-block size-2 rounded-full" style={{ background: COLOR[t] }} />{t}</Side>)}
            </Group>
            {data && <p className="px-4 text-[13px] leading-snug text-muted-foreground">Watching {data.roster.count.toLocaleString()} coaches. Tracker uploaded {day(data.roster.updatedAt)}.</p>}
          </aside>
        )}

        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
            {!wide && <Pick label="Queue" value={queue} set={(v) => { setQueue(v); setQ('') }} items={QUEUES.map(([k, l, f]) => [k, `${l} (${moves.filter(f).length})`])} />}
            {!wide && <Pick label="Type of move" value={[...types][0] || 'all'} set={(v) => setTypes(v === 'all' ? new Set() : new Set([v]))} items={[['all', 'Every type'], ...(data?.moveTypes || []).map((t) => [t, t] as [string, string])]} />}
            <Pick label="Level" value={level} set={setLevel} items={[['all', 'All levels'], ['NFL', 'NFL'], ['FBS', 'FBS'], ['FCS', 'FCS'], ['Other', 'Other levels']]} />
            <Pick label="Sort" value={sort} set={setSort} items={[['new', 'Newest first'], ['old', 'Oldest first'], ['name', 'Coach A to Z'], ['team', 'New team A to Z'], ['from', 'Old team A to Z'], ['title', 'New title A to Z'], ['row', 'Tracker row']]} />
            <span className="ml-auto text-[13px] text-muted-foreground">{q ? `${plural(list.length, 'result')} in every queue` : plural(list.length, 'move')}</span>
          </div>
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
            {!data ? <Empty title="Loading moves…" /> : !list.length ? <Empty title={queue === 'new' && !q && !types.size ? 'You’re all caught up' : 'No moves match'}>{queue === 'new' && !q && !types.size ? 'New moves land here after each scan.' : 'Try a different queue or clear the filters.'}</Empty> : list.map((m, i) => {
              const head = (sort === 'new' || sort === 'old') && (i === 0 || when(list[i - 1]) !== when(m))
              const on = wide && m === cur
              return (
                <div key={m.id}>
                  {head && <h2 className="sticky top-0 z-10 bg-background px-4 pb-1 pt-3 text-[13px] text-muted-foreground">{day(when(m))}</h2>}
                  <button data-id={m.id} aria-current={on} onClick={() => { setCur(m.id); if (!wide) setSheet(true) }}
                    className={cn('grid w-full grid-cols-[84px_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-l-2 border-l-transparent px-4 py-2.5 text-left hover:bg-card focus-visible:-outline-offset-2', on && 'border-l-primary bg-accent hover:bg-accent')}>
                    <span className="flex items-center gap-1"><Logo name={m.from_team} size={32} /><ArrowRight className="size-3.5 shrink-0" style={{ color: COLOR[m.move_type] }} />{m.to_team ? <Logo name={m.to_team} size={32} /> : <span className="w-8 text-center text-muted-foreground"><X className="mx-auto size-4" /></span>}</span>
                    <span className="min-w-0"><span className="block truncate font-medium">{m.coach_name}</span><span className="block truncate text-[13.5px] text-muted-foreground">{m.to_team ? [m.to_team, m.to_title].filter(Boolean).join(', ') : ['From ' + (m.from_team || 'an unknown team'), m.from_title].filter(Boolean).join(', ')}</span></span>
                    <span className="text-right text-[13.5px]"><span className="block font-medium" style={{ color: COLOR[m.move_type] }}>{m.move_type}</span><span className="block text-[13px] text-muted-foreground">{m.verified === false ? 'Single source' : m.certainty === 'official' ? 'Official' : 'Reported'}</span></span>
                  </button>
                </div>
              )
            })}
          </div>
        </section>

        {wide ? <aside className="w-[clamp(400px,36vw,560px)] shrink-0 border-l bg-card">{detail}</aside> : (
          <Sheet open={sheet && !!cur} onOpenChange={setSheet}><SheetContent side="bottom" className="h-[92dvh] rounded-t-lg bg-card p-0"><SheetTitle className="sr-only">{cur?.coach_name}</SheetTitle><SheetDescription className="sr-only">Move details</SheetDescription>{detail}</SheetContent></Sheet>
        )}
      </div>
      {data && <Dialogs panel={panel} close={() => setPanel(null)} data={data} remove={remove} saved={async (m) => { setPanel(null); await load(); setQueue('confirmed'); setTypes(new Set()); setLevel('all'); setQ(''); setCur(m.id); if (!wide) setSheet(true) }} />}
      <Toaster theme="dark" position={wide ? 'bottom-left' : 'top-center'} />
    </div>
  )
}

function Group({ title, clear, children }: { title: string; clear?: () => void; children: ReactNode }) {
  return <div className="mb-5"><div className="flex justify-between px-4 pb-1 text-[13px] text-muted-foreground"><span>{title}</span>{clear && <button className="text-primary hover:underline" onClick={clear}>Clear</button>}</div>{children}</div>
}
function Side({ on, n, onClick, children }: { on: boolean; n: number; onClick: () => void; children: ReactNode }) {
  return <button aria-pressed={on} onClick={onClick} className={cn('flex w-full items-center justify-between border-l-2 border-transparent px-4 py-1.5 text-left hover:bg-accent focus-visible:-outline-offset-2', on && 'border-primary bg-accent font-medium', !n && !on && 'text-muted-foreground')}><span>{children}</span><span className="tabular-nums text-muted-foreground">{n}</span></button>
}
function Pick({ label, value, set, items }: { label: string; value: string; set: (v: string) => void; items: [string, string][] }) {
  return <Select value={value} onValueChange={set}><SelectTrigger aria-label={label} className="h-9 w-auto gap-2"><SelectValue /></SelectTrigger><SelectContent>{items.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
}

function Detail({ m, data, tracker: c, act, ask, checkSid, go }: { m: Move; data: State; tracker?: Coach; act: (m: Move, s: string) => void; ask: () => void; checkSid: (m: Move) => void; go: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { setAll(false); box.current?.scrollTo(0, 0) }, [m.id])
  const srcs = [...(m.sources || [])].sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')))
  const total = Math.max(m.source_count || 0, srcs.length)
  const others = data.moves.filter((x) => x !== m && (m.row ? x.row === m.row : x.coach_name === m.coach_name)).sort((a, b) => when(b).localeCompare(when(a)))
  const sid = m.to_team ? data.sids.find((s) => sameTeam(s.team, m.to_team)) : undefined
  const Side2 = ({ team, title, word }: { team?: string | null; title?: string | null; word: string }) => (
    <div className="min-w-0">{team ? <Logo name={team} size={72} /> : <div className="h-[72px]" />}<p className="mt-2 font-medium leading-tight">{team || word}</p><p className="mt-0.5 text-[14px] leading-snug text-muted-foreground">{title}</p></div>
  )
  return (
    <div className="flex h-full flex-col">
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto p-5 lg:p-6">
        <p className="pr-8 text-[14px]"><span className="font-medium" style={{ color: COLOR[m.move_type] }}>{m.move_type}</span><span className="text-muted-foreground">, {m.certainty === 'official' ? 'official' : 'reported'} {day(when(m))}</span></p>
        <h2 className="mt-1 font-display text-[40px] font-medium leading-none">{m.coach_name}</h2>
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)_32px_minmax(0,1fr)] gap-3">
          <Side2 team={m.from_team} title={m.from_title} word="Unknown" />
          <ArrowRight className="mt-6 size-6" style={{ color: COLOR[m.move_type] }} />
          <Side2 team={m.to_team} title={m.to_title} word={outWord(m)} />
        </div>
        {m.summary && <p className="mt-5 text-[16px]">{m.summary}</p>}

        <Part title="Sources" note={plural(total, 'source')}>
          {(all ? srcs : srcs.slice(0, 3)).map((s: Source, i) => (
            <a key={i} href={s.url} target="_blank" rel="noopener noreferrer" className="group block py-1.5"><span className="block leading-snug group-hover:underline">{s.title || s.url}</span><span className="text-[13px] text-info">{s.source || 'Source'}{s.date && `, ${day(s.date, false)}`}</span></a>
          ))}
          {!srcs.length && <p className="text-muted-foreground">No source link.</p>}
          {all && total > srcs.length && <p className="text-[13px] text-muted-foreground">Showing the first {srcs.length} of {total}.</p>}
          {srcs.length > 3 && <button className="mt-1 text-[14px] text-primary hover:underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${srcs.length - 3} more`}</button>}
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
      <div className="flex shrink-0 items-center gap-2 border-t p-3">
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
  return <section className="mt-5 border-t pt-4"><div className="mb-1.5 flex items-center justify-between gap-3"><h3 className="font-medium">{title}</h3><span className="text-[13px] text-muted-foreground">{note}</span></div>{children}</section>
}
