import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from './api'
import { plural } from './shared'
import { norm } from './teams'
import type { Move, ScanRun, State } from './types'

export type Panel = null | { kind: 'add' } | { kind: 'log' } | { kind: 'delete'; move: Move }
type Props = { panel: Panel; close: () => void; data: State; remove: (m: Move) => void; saved: (m: Move) => void }

export function Dialogs({ panel, close, data, remove, saved }: Props) {
  return (
    <Dialog open={!!panel} onOpenChange={(o) => !o && close()}>
      {panel?.kind === 'delete' && (
        <DialogContent className="max-w-[440px]">
          <DialogTitle className="cond text-[30px] font-extrabold leading-none tracking-normal">Delete this move?</DialogTitle>
          <DialogDescription>{panel.move.coach_name}, {panel.move.move_type.toLowerCase()}. This can’t be undone, and scans will never bring it back. If you only want it out of the way, dismiss it instead.</DialogDescription>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={close}>Keep it</Button><Button variant="destructive" onClick={() => remove(panel.move)}>Delete move</Button></div>
        </DialogContent>
      )}
      {panel?.kind === 'add' && <DialogContent className="max-h-[92dvh] max-w-[620px] overflow-y-auto"><AddMove data={data} close={close} saved={saved} /></DialogContent>}
      {panel?.kind === 'log' && <DialogContent className="max-h-[88dvh] max-w-[900px] overflow-y-auto"><ScanLog data={data} /></DialogContent>}
    </Dialog>
  )
}

const BLANK = { coach_name: '', row: '', move_type: '', from_team: '', from_title: '', to_team: '', to_title: '', effective_date: '', certainty: 'reported', source_url: '', summary: '' }
function AddMove({ data, close, saved }: { data: State; close: () => void; saved: (m: Move) => void }) {
  const [f, setF] = useState({ ...BLANK, move_type: data.moveTypes[0], effective_date: new Date().toLocaleDateString('en-CA') }), [busy, setBusy] = useState(false)
  const set = (k: keyof typeof BLANK) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const link = (e: { target: { value: string } }) => {
    const v = norm(e.target.value), c = v.trim() && data.roster.coaches.find((x) => norm(`${x.first} ${x.last}`) === v)
    setF((x) => c ? { ...x, coach_name: e.target.value, row: String(c.row), from_team: x.from_team || c.current || '', from_title: x.from_title || c.title || '' } : { ...x, coach_name: e.target.value })
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true)
    try { const { move } = await api<{ move: Move }>('moves', 'POST', f); toast.success(`${move.coach_name}’s move is logged.`); saved(move) } catch (err) { toast.error(err instanceof Error ? err.message : String(err)); setBusy(false) }
  }
  const box = 'h-10 w-full rounded border border-input bg-card px-3 text-base'
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2"><DialogTitle className="cond text-[30px] font-extrabold leading-none tracking-normal">Log a move</DialogTitle><DialogDescription className="mt-2">For moves you hear about on X, a podcast or a phone call. Pick a name from your tracker and his row, team and title fill in.</DialogDescription></div>
      <Field label="Coach"><Input required list="coaches" autoComplete="off" value={f.coach_name} onChange={link} className="h-10 bg-card text-base" /><datalist id="coaches">{data.roster.coaches.filter((c) => c.first && c.last).map((c) => <option key={c.row} value={`${c.first} ${c.last}`}>{`Row ${c.row}, ${c.current || 'no team'}`}</option>)}</datalist></Field>
      <Field label="Tracker row"><Input type="number" min={4} value={f.row} onChange={set('row')} className="h-10 bg-card text-base" /></Field>
      <Field label="Type of move"><select value={f.move_type} onChange={set('move_type')} className={box}>{data.moveTypes.map((t) => <option key={t}>{t}</option>)}</select></Field>
      <Field label="How sure"><select value={f.certainty} onChange={set('certainty')} className={box}><option value="reported">Reported</option><option value="official">Official</option></select></Field>
      {([['from_team', 'From team'], ['from_title', 'Old title'], ['to_team', 'To team'], ['to_title', 'New title']] as const).map(([k, l]) => <Field key={k} label={l}><Input value={f[k]} onChange={set(k)} className="h-10 bg-card text-base" /></Field>)}
      <Field label="Date"><Input type="date" value={f.effective_date} onChange={set('effective_date')} className="h-10 bg-card text-base" /></Field>
      <Field label="Source link"><Input type="url" placeholder="https://" value={f.source_url} onChange={set('source_url')} className="h-10 bg-card text-base" /></Field>
      <div className="sm:col-span-2"><Field label="Note"><Input value={f.summary} onChange={set('summary')} className="h-10 bg-card text-base" /></Field></div>
      <div className="mt-1 flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="outline" className="h-10" onClick={close}>Cancel</Button><Button type="submit" className="h-10 font-semibold" disabled={busy}>{busy ? 'Saving…' : 'Save move'}</Button></div>
    </form>
  )
}
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block"><span className="mb-1 block text-[13px] text-muted-foreground">{label}</span>{children}</label>

function ScanLog({ data }: { data: State }) {
  const runs = data.meta.runs || [], last = runs[0], src = data.sources
  const cols: [string, (r: ScanRun) => ReactNode][] = [['Headlines', (r) => r.collected], ['New', (r) => r.newItems], ['Coaching', (r) => r.relevant], ['Tracker names', (r) => r.withCandidates], ['Articles read', (r) => r.claudeCalls], ['New moves', (r) => r.newMoves], ['Carried over', (r) => r.remaining ?? 0]]
  return (
    <div className="min-w-0 space-y-4">
      <div><DialogTitle className="cond text-[30px] font-extrabold leading-none tracking-normal">Scan history and sources</DialogTitle>
        <DialogDescription className="mt-2 max-w-[78ch]">Scans run on their own about every 8 hours. Only articles that name a coach from your tracker get read, and a scan that runs out of time picks up where it left off.{last?.nameSearch && ` ${last.nameSearch}. Every coach is also searched by name in turn, so a full pass takes about three scans.`}{!!last?.skippedOld && ` The last scan skipped ${plural(last.skippedOld, 'move')} your tracker already shows.`}</DialogDescription></div>
      {runs.length ? (
        <div className="overflow-x-auto"><table className="w-full text-left text-[14px]">
          <thead className="text-[13px] text-muted-foreground"><tr className="border-b"><th className="py-2 pr-4 font-medium">Started</th>{cols.map(([l]) => <th key={l} className="py-2 pr-4 font-medium">{l}</th>)}<th className="py-2 font-medium">Issues</th></tr></thead>
          <tbody>{runs.map((r, i) => (
            <tr key={i} className="border-b align-top"><td className="whitespace-nowrap py-2 pr-4">{new Date(r.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}<span className="block text-[13px] text-muted-foreground">{r.trigger === 'manual' ? 'You started it' : 'Automatic'}{r.chain ? `, part ${r.chain + 1}` : ''}</span></td>
              {cols.map(([l, f]) => <td key={l} className="py-2 pr-4 tabular-nums">{f(r)}</td>)}
              <td className="py-2">{r.errors?.length ? <details><summary className="cursor-pointer">{r.errors.length}</summary>{r.errors.map((e, j) => <p key={j} className="max-w-[320px] break-words text-[13px] text-muted-foreground">{e}</p>)}</details> : 'None'}</td></tr>
          ))}</tbody>
        </table></div>
      ) : <p className="text-muted-foreground">No scans have run yet.</p>}
      {last && (!!last.rejected?.length || last.skips) && <Fold title="What the last scan filtered out">{Object.entries(last.skips || {}).map(([k, n]) => <li key={k}>{n} {k}</li>)}{last.rejected?.map((x, i) => <li key={'r' + i}>Failed the fact check: {x}</li>)}</Fold>}
      {src && <Fold title={`Where it looks (${src.footballscoop.length + src.feeds.length})`}>{src.footballscoop.map((u) => <li key={u}>FootballScoop {u.replace(/https:\/\/(www\.)?footballscoop\.com/, '')}</li>)}{src.feeds.map((x) => <li key={x}>{x.replace(' · ', ', ')}</li>)}</Fold>}
    </div>
  )
}
const Fold = ({ title, children }: { title: string; children: ReactNode }) => <details><summary className="cursor-pointer font-medium">{title}</summary><ul className="mt-2 space-y-1 text-[14px] text-muted-foreground">{children}</ul></details>
