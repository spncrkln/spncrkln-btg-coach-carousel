import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, Ellipsis, LayoutGrid, List, Search, Trash2, X } from 'lucide-react'
import { toast, Toaster } from 'sonner'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api } from './api'
import { Dialogs, type Panel } from './Dialogs'
import { day, Dot, Empty, plural, useWide } from './shared'
import { findTeam, levelOf, nice, norm, sameTeam, setTeams, type Team } from './teams'
import { dateOf as when, exportConfirmed, readTracker, trackerSids } from './tracker'
import type { Coach, Move, Sid, SidResult, State } from './types'

const COLOR: Record<string, string> = { Hired: '#0b7a45', Promoted: '#0a5fb5', 'Title Change': '#5b45c9', Interim: '#0b7480', Fired: '#c4291c', Resigned: '#946200', Departed: '#b1500b', Retired: '#59616b', 'Passed Away': '#3d3d3d' }
/** A move he confirmed counts as confirmed even if only one outlet had it. The export already treats it that way. */
const main = (m: Move) => (m.verified !== false || m.status === 'confirmed') && !m.historical && !m.past
const QUEUES: [string, string, (m: Move) => boolean][] = [
  ['all', 'Everything', () => true],
  ['confirmed', 'Confirmed', (m) => main(m) && m.status === 'confirmed'],
  ['new', 'Needs review', (m) => main(m) && m.status === 'new'],
  ['active', 'New and confirmed', (m) => main(m) && m.status !== 'dismissed'],
  ['unverified', 'Single source', (m) => m.verified === false && !m.historical && !m.past && m.status === 'new'],
  ['historical', 'Earlier deaths', (m) => !!m.historical],
  ['past', 'Past seasons', (m) => !!m.past],
  ['dismissed', 'Dismissed', (m) => m.status === 'dismissed'],
]
const month = (d: string) => new Date(d.slice(0, 7) + '-15T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
const time = (d?: string | null) => (d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
/** Scans run on their own at midnight, 8 AM and 4 PM UTC. */
const nextScan = () => { const d = new Date(); d.setUTCHours(Math.floor(d.getUTCHours() / 8) * 8 + 8, 0, 0, 0); return time(d.toISOString()) }
const oops = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
const sidBusy = (s?: Sid) => !!s && ['queued', 'checking'].includes(s.status) && Date.now() - Date.parse(s.queuedAt || '') < 14 * 60e3

const stays = (m: Move) => !!m.to_team && !!m.from_team && sameTeam(m.from_team, m.to_team)
const outWord = (m: Move) => ({ Retired: 'Retired', 'Passed Away': 'In memoriam', Fired: 'Out', Resigned: 'Out', Departed: 'Out' } as Record<string, string>)[m.move_type] || 'Not known yet'
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const broken = new Set<string>()
function Logo({ name, size }: { name?: string | null; size: number }) {
  const t = findTeam(name), src = t && (t.logo || t.dark)
  const [, redraw] = useState(0)
  if (src && !broken.has(src)) return <img src={src} alt="" width={size} height={size} loading="lazy" onError={() => { broken.add(src); redraw((n) => n + 1) }} className="shrink-0 object-contain" style={{ width: size, height: size }} />
  const letters = (name || '').replace(/\(.*?\)/g, '').split(/[\s/-]+/).filter((x) => x && !/^(of|the|and|university|college)$/i.test(x)).slice(0, 3).map((x) => x[0]).join('').toUpperCase()
  return <span aria-hidden className="mono" style={{ width: size, height: size, fontSize: size * 0.38 }}>{letters}</span>
}

export default function Carousel() {
  const [data, setData] = useState<State | null>(null), [error, setError] = useState<string | null>(null), [teamCount, teamsIn] = useState(0)
  const [panel, setPanel] = useState<Panel>(null), [busy, setBusy] = useState<string | null>(null)
  const [queue, setQueue] = useState('all'), [types, setTypes] = useState<Set<string>>(new Set()), [level, setLevel] = useState('all'), [sort, setSort] = useState('new'), [q, setQ] = useState('')
  // The open card. Null when every card is closed.
  const [curId, setCur] = useState<string | null>(null), [view, setView] = useState<'cards' | 'list'>('cards')
  const wide = useWide(821), search = useRef<HTMLInputElement>(null), page = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null), [width, setWidth] = useState(1300)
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
  const at = list.findIndex((m) => m.id === curId), cur = list[at] as Move | undefined

  const go = (d: number) => { const m = list[Math.min(list.length - 1, Math.max(0, at + d))]; if (m) setCur(m.id) }
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (pending.current.size) e.preventDefault() }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f) }, [])
  const setStatus = (id: string, status: string) => setData((d) => d && { ...d, moves: d.moves.map((x) => (x.id === id ? { ...x, status } : x)) })
  const saveStatus = async (m: Move, status: string, back: string) => {
    pending.current.set(m.id, status); setStatus(m.id, status)
    try { await api('moves/' + m.id, 'PATCH', { status }) } catch (e) {
      if (pending.current.get(m.id) === status) { setStatus(m.id, back); toast.error(`${m.coach_name} wasn’t updated.`, { description: e instanceof Error ? e.message : undefined }) }
    }
    if (pending.current.get(m.id) === status) pending.current.delete(m.id)
  }
  /** Opens the next card, so a review can go straight down the board. */
  const step = () => setCur((list[at + 1] || list[at - 1])?.id ?? null)
  const act = (m: Move, status: string) => {
    const before = m.status, opened = m === cur
    const leaves = !q && !QUEUES.find(([k]) => k === queue)![2]({ ...m, status })
    if (opened && (leaves || queue === 'new')) step()
    saveStatus(m, status, before)
    toast(`${m.coach_name} ${status === 'new' ? 'moved back to review' : status}.`, { action: { label: 'Undo', onClick: () => { saveStatus(m, before, status); if (opened) setCur(m.id) } } })
  }
  const remove = async (m: Move) => {
    try { await api('moves/' + m.id, 'DELETE'); setCur(null); setData((d) => d && { ...d, moves: d.moves.filter((x) => x.id !== m.id) }); setPanel(null); toast(`${m.coach_name}’s move was deleted.`) } catch (e) { oops(e) }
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
    if (e.defaultPrevented) return // Esc already closed a menu or a dialog
    if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || e.metaKey || e.ctrlKey || e.altKey) return
    if (document.querySelector('[role=menu]') || panel) return
    const k = e.key.toLowerCase()
    if (k === '/') { e.preventDefault(); search.current?.focus() }
    else if (k === 'escape') setCur(null)
    else if (k === 'j' || (cur && k === 'arrowright')) { e.preventDefault(); go(1) }
    else if (cur && (k === 'k' || k === 'arrowleft')) { e.preventDefault(); go(-1) }
    else if (cur && k === 'c' && cur.status !== 'confirmed') act(cur, 'confirmed')
    else if (cur && k === 'd' && cur.status !== 'dismissed') act(cur, 'dismissed')
  }
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [])

  useEffect(() => { if (!sheet.current) return; const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width)); ro.observe(sheet.current); return () => ro.disconnect() }, [!data && !!error])
  // Details open under the row the card sits in, so no other card has to move sideways.
  const cols = Math.max(1, Math.floor(width / 320)), after = at < 0 ? -1 : Math.min(list.length - 1, at - (at % cols) + cols - 1)
  // Bring the details into view without pushing the card itself off the top.
  useLayoutEffect(() => {
    const p = page.current, box = document.getElementById('more'), card = curId && p?.querySelector(`[data-id="${CSS.escape(curId)}"]`)
    if (!p || !box || !card) return
    const f = p.getBoundingClientRect(), top = card.getBoundingClientRect().top - f.top - 12, over = box.getBoundingClientRect().bottom - f.bottom + 12
    const by = top < 0 ? top : Math.max(0, Math.min(over, top))
    if (by) p.scrollBy({ top: by, behavior: calm() ? 'auto' : 'smooth' })
  }, [curId, view])
  // When a list opens, each new team's magnet slides across from the old team. Once, and only for the first rows.
  useEffect(() => {
    if (!data || view !== 'cards' || calm()) return
    sheet.current?.querySelectorAll<HTMLElement>('.coach').forEach((el, i) => {
      if (i > 11) return
      const a = el.querySelector('.a .puck'), b = el.querySelector('.b .puck:not(.none)'), t = { duration: 650, delay: 120 + i * 60, easing: 'cubic-bezier(.4,0,.15,1)', fill: 'backwards' as const }
      if (a && b) b.animate([{ transform: `translateX(${a.getBoundingClientRect().left - b.getBoundingClientRect().left}px)` }, { transform: 'none' }], t)
      el.querySelector('.ln')?.animate([{ strokeDasharray: '1', strokeDashoffset: 1 }, { strokeDasharray: '1', strokeDashoffset: 0 }], t)
      el.querySelector('.hd')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, delay: t.delay + 600, fill: 'backwards' })
    })
  }, [!data, queue, view])

  if (error && !data) return <Empty title="Couldn’t load the moves">{error}. Reload the page to try again.</Empty>
  const plain = !q && !types.size && level === 'all', scanOn = scanning || busy === 'scan'
  const pickType = (t: string) => setTypes((s) => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })
  const toggle = (m: Move) => setCur(m.id === curId ? null : m.id)
  const more = (m: Move, x?: number) => <More key={'more' + m.id} m={m} data={data!} x={x} tracker={m.row ? byRow.get(m.row) : undefined} act={act} ask={() => setPanel({ kind: 'delete', move: m })} checkSid={checkSid} go={(id) => { setTypes(new Set()); setLevel('all'); setQ(m.coach_name); setCur(id) }} />

  return (
    <div className="cb" ref={page}>
      <header>
        <h1>Coach Carousel</h1>
        <div className="find"><Search size={17} /><input ref={search} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setQ(''), search.current?.blur())} placeholder="Find a coach or team" aria-label="Search every move" />{q && <button aria-label="Clear search" onClick={() => setQ('')}><X size={16} /></button>}</div>
        {data && <button className="last" title="Scan history and sources" onClick={() => setPanel({ kind: 'log' })}>{scanning ? <>Scanning<br />{data.meta.scanning?.stage}</> : <>{data.meta.lastScan ? `Scanned ${time(data.meta.lastScan.finishedAt || data.meta.lastScan.startedAt)}` : 'No scans yet'}<br />Next one {nextScan()}</>}</button>}
        <input ref={file} type="file" accept=".xlsx,.xlsm,.xls" hidden aria-label="Tracker file" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
        {wide && <><button className="q" onClick={() => setPanel({ kind: 'add' })}>Log a move</button><button className="q" onClick={doExport}>Export</button></>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button className="q" aria-label="More tools">{busy === 'upload' ? 'Reading…' : <Ellipsis size={20} />}</button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[230px]">
            {!wide && <><DropdownMenuItem onSelect={() => setPanel({ kind: 'add' })}>Log a move</DropdownMenuItem><DropdownMenuItem onSelect={doExport}>Export confirmed</DropdownMenuItem></>}
            <DropdownMenuItem onSelect={() => file.current?.click()}>Upload tracker</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPanel({ kind: 'log' })}>Scan history and sources</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button className="go" disabled={!data || scanOn} onClick={scan}>{scanOn ? 'Scanning…' : 'Scan now'}</button>
      </header>
      {data?.hasKey === false && <p className="note">Scans can’t read articles yet. Add BTG_CAROUSEL_ANTHROPIC_API_KEY to the site’s environment variables in Netlify, then redeploy.</p>}

      <nav className="tally" aria-label="Lists">{QUEUES.map(([k, l, f]) => {
        const n = moves.filter(f).length, on = !q && queue === k
        return k === 'past' && !n && !on ? null : <button key={k} aria-current={on ? 'page' : undefined} onClick={() => { setQueue(k); setQ(''); setCur(null) }}><b>{n}</b>{l}</button>
      })}</nav>
      <div className="tune">
        <div className="kinds" role="group" aria-label="Type of move"><button aria-pressed={!types.size} onClick={() => setTypes(new Set())}>All</button>{kinds.map(([t, n]) => <button key={t} aria-pressed={types.has(t)} onClick={() => pickType(t)}><s style={{ background: COLOR[t] }} />{t}<i>{n}</i></button>)}</div>
        {q && <span>{plural(list.length, 'result')} from every list</span>}
        <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level">{[['all', 'All levels'], ['NFL', 'NFL'], ['FBS', 'FBS'], ['FCS', 'FCS'], ['Other', 'Other levels']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Order">{[['new', 'Newest first'], ['old', 'Oldest first'], ['name', 'Last name'], ['team', 'New team'], ['from', 'Old team'], ['title', 'New title'], ['row', 'Tracker row']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <div className="flip" role="group" aria-label="Layout"><button aria-pressed={view === 'cards'} onClick={() => setView('cards')}><LayoutGrid size={16} />Cards</button><button aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={16} />List</button></div>
      </div>

      <main className={`sheet ${view} ${!q && ['confirmed', 'dismissed'].includes(queue) ? 'same' : ''}`} ref={sheet} style={{ ['--n' as string]: cols }}>
        {!data ? <div className="empty"><Empty title="Loading moves…" /></div> : !list.length ? <div className="empty"><Empty title={!plain ? 'No moves match' : queue === 'new' ? 'You’re all caught up' : queue === 'confirmed' ? 'Nothing confirmed yet' : 'Nothing here right now'}>{!plain ? 'Try another list or clear the filters.' : queue === 'new' ? 'New moves land here after each scan.' : queue === 'confirmed' ? 'Open Needs review and confirm the moves that check out.' : ''}</Empty></div>
          : view === 'cards' ? list.map((m, i) => [<Card key={m.id} m={m} on={i === at} toggle={toggle} act={act} />, i === after && more(cur!, ((at % cols) + 0.5) * (width / cols))])
          : list.map((m, i) => [(sort === 'new' || sort === 'old') && (i === 0 || when(list[i - 1]).slice(0, 7) !== when(m).slice(0, 7)) && <h2 key={'h' + m.id}>{month(when(m))}</h2>, <Line key={m.id} m={m} on={i === at} toggle={toggle} act={act}>{i === at && more(m)}</Line>])}
      </main>
      {data && <Dialogs panel={panel} close={() => setPanel(null)} data={data} remove={remove} saved={async (m) => { setPanel(null); await load(); setQueue('all'); setTypes(new Set()); setLevel('all'); setQ(''); setCur(m.id) }} />}
      <Toaster theme="light" position={wide ? 'bottom-center' : 'top-center'} />
    </div>
  )
}

type CardProps = { m: Move; on: boolean; toggle: (m: Move) => void; act: (m: Move, s: string) => void }
const Quick = ({ m, act }: Pick<CardProps, 'm' | 'act'>) => <span className="quick"><button aria-label={`Confirm ${m.coach_name}`} title="Confirm" onClick={() => act(m, 'confirmed')}><Check size={18} /></button><button aria-label={`Dismiss ${m.coach_name}`} title="Dismiss" onClick={() => act(m, 'dismissed')}><X size={18} /></button></span>
/** Says where a move stands, for lists that mix them. The board hides it when every card would say the same. */
const State = ({ s }: { s: string }) => s === 'confirmed' ? <span className="state yes"><Check size={16} />Confirmed</span> : s === 'dismissed' ? <span className="state">Dismissed</span> : null
const Side = ({ team, title, word, slot }: { team?: string | null; title?: string | null; word: string; slot: string }) => (
  <div className={`side ${slot}`}>{team ? <span className="puck"><Logo name={team} size={50} /></span> : <span className="puck none" />}<b>{nice(team) || word}</b><span>{title}</span></div>
)
/** One coach on the board: the name magnet, the two team magnets and the marker line. Everything else waits for a click. */
function Card({ m, on, toggle, act }: CardProps) {
  // Each magnet sits a hair off level, and each line bends a little differently, but always the same way for the same move.
  const n = [...m.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7), bow = (n % 9) - 4, gone = !m.to_team && (m.move_type === 'Passed Away' || m.move_type === 'Retired')
  return (
    <article className={`coach ${on ? 'on' : ''}`} data-id={m.id} style={{ ['--c' as string]: COLOR[m.move_type] }} onClick={(e) => { if (!(e.target as HTMLElement).closest('.quick')) toggle(m) }}>
      <button className="strip" style={{ rotate: `${((n % 7) - 3) * 0.16}deg` }} aria-expanded={on} aria-controls={on ? 'more' : undefined}><b>{m.coach_name}</b><span>{m.move_type}</span></button>
      <div className={`trip ${gone ? 'gone' : ''}`}>
        <Side slot="a" team={m.from_team} title={m.from_title} word="Last team unknown" />
        {gone ? <p className="word">{outWord(m)}</p> : <>
          <svg className="mark" viewBox="0 0 90 40" preserveAspectRatio="none" aria-hidden><path className="ln" pathLength={1} d={`M4 ${21 + bow / 3}Q42 ${17 - bow} 83 20`} /><path className="hd" d="M70 9L84 20L69 30" /></svg>
          <Side slot="b" team={m.to_team} title={m.to_title} word={outWord(m)} /></>}
      </div>
      <div className="foot"><time>{day(when(m), false)}</time>{m.status === 'new' ? <Quick m={m} act={act} /> : <State s={m.status} />}<ChevronDown className="chev" size={20} aria-hidden /></div>
    </article>
  )
}
function Line({ m, on, toggle, act, children }: CardProps & { children: React.ReactNode }) {
  return (
    <div className="line" data-id={m.id} style={{ ['--c' as string]: COLOR[m.move_type] }}>
      <button className="row" aria-expanded={on} aria-controls={on ? 'more' : undefined} onClick={() => toggle(m)}>
        <time>{day(when(m), false)}</time><span className="strip"><b>{m.coach_name}</b><span>{m.move_type}</span></span>
        <span className="tm">{m.from_team && <><Logo name={m.from_team} size={34} /><span><b>{nice(m.from_team)}</b><small>{m.from_title}</small></span></>}</span><ArrowRight size={20} color={COLOR[m.move_type]} />
        <span className="tm">{m.to_team && !stays(m) && <Logo name={m.to_team} size={34} />}<span><b>{stays(m) ? 'Same team' : nice(m.to_team) || outWord(m)}</b><small>{m.to_title}</small></span></span></button>
      {m.status !== 'new' ? <State s={m.status} /> : !on && <Quick m={m} act={act} />}
      {children}
    </div>
  )
}

/** What a click opens: the story, the decision, the sources, his tracker row, his other moves and the SID. */
function More({ m, data, x, tracker: c, act, ask, checkSid, go }: { m: Move; data: State; x?: number; tracker?: Coach; act: (m: Move, s: string) => void; ask: () => void; checkSid: (m: Move) => void; go: (id: string) => void }) {
  const [all, setAll] = useState(false), [why, setWhy] = useState(false), [row, setRow] = useState(false)
  const srcs = [...(m.sources || [])].sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9'))), total = Math.max(m.source_count || 0, srcs.length)
  const others = data.moves.filter((o) => o !== m && (m.row ? o.row === m.row : o.coach_name === m.coach_name)).sort((a, b) => when(b).localeCompare(when(a)))
  const sid = m.to_team ? data.sids.find((s) => sameTeam(s.team, m.to_team)) : undefined
  const facts = c ? ([['Listed at', c.current || 'None'], ['Title', c.title], ['Colleges', c.colleges], ['NFL', c.nflTeams], ['Years', c.years], ['Alma mater', c.alma]] as [string, string?][]).filter(([, v]) => v) : []
  return (
    <section id="more" className="more-box" aria-label={`Details for ${m.coach_name}`} style={{ ['--c' as string]: COLOR[m.move_type], ['--x' as string]: `${x ?? -100}px` }}>
      <div>
        <p className="meta">{m.certainty === 'official' ? 'Official' : 'Reported'} {day(when(m))}{m.verified === false && ', single source'}</p>
        {m.summary && <p className="sum">{m.summary}</p>}
        {((m.from_title || '').length > 34 || (m.to_title || '').length > 34) && <p className="full">{m.from_title && <><b>{nice(m.from_team)}</b> {m.from_title}<br /></>}{m.to_title && <><b>{nice(m.to_team)}</b> {m.to_title}</>}</p>}
        {m.origin === 'scan' && m.match_reason && <><button className="why" aria-expanded={why} onClick={() => setWhy(!why)}><b className={m.match_confidence}>{(m.match_confidence || 'unknown').replace(/^./, (a) => a.toUpperCase())} match</b><u>{why ? 'Hide why' : 'Why?'}</u></button>{why && <p className="full">{m.match_reason}</p>}</>}
        <div className="acts">
          {m.status !== 'confirmed' ? <button className="go" onClick={() => act(m, 'confirmed')}><Check size={17} />Confirm<kbd>C</kbd></button> : <span className="ok"><Check size={17} />Confirmed</span>}
          {m.status !== 'dismissed' ? <button className="q" onClick={() => act(m, 'dismissed')}><X size={17} />Dismiss<kbd>D</kbd></button> : <button className="q" onClick={() => act(m, 'new')}>Restore</button>}
          <button className="q bin" aria-label="Delete this move" title="Delete this move" onClick={ask}><Trash2 size={17} /></button>
        </div>
      </div>
      <div>
        <div className="sources">
          {(all ? srcs : srcs.slice(0, 3)).map((s, i) => <a key={i} href={s.url} target="_blank" rel="noopener noreferrer"><b>{s.title || s.url}</b><span>{s.source || 'Source'}{s.date && `, ${day(s.date, false)}`}</span></a>)}
          {!srcs.length && <p>No source link.</p>}
          {all && total > srcs.length && <span>Showing the first {srcs.length} of {total}. </span>}
          {srcs.length > 3 && <button className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${srcs.length - 3} more`}</button>}
        </div>
        {m.to_team && <div className="part"><h4>SID at {nice(m.to_team)}<button className="link" disabled={sidBusy(sid)} onClick={() => checkSid(m)}>{sidBusy(sid) ? 'Checking…' : sid ? 'Check again' : 'Check SID'}</button></h4><SidInfo sid={sid} team={m.to_team} /></div>}
        <div className="part"><h4>{m.row ? `Tracker row ${m.row}` : 'Not linked to a tracker row'}{facts.length > 0 && <button className="link" aria-expanded={row} onClick={() => setRow(!row)}>{row ? 'Hide' : 'Show'}</button>}</h4>{row && <dl>{facts.map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}</div>
        {others.length > 0 && <div className="part"><h4>{others.length === 1 ? 'His other move' : `His ${others.length} other moves`}</h4>{others.map((o) => <button key={o.id} onClick={() => go(o.id)} className="block py-1 text-left hover:underline"><b className="font-semibold" style={{ color: COLOR[o.move_type] }}>{o.move_type}</b> {[o.from_team && `from ${nice(o.from_team)}`, o.to_team && `to ${nice(o.to_team)}`].filter(Boolean).join(' ')}, {day(when(o))}{o.status === 'dismissed' && ', dismissed'}</button>)}</div>}
      </div>
    </section>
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
