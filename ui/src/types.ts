export type Source = { url: string; title?: string; source?: string; date?: string }
export type Move = {
  id: string; row?: number | null; coach_name: string; move_type: string; certainty: string; from_team?: string | null; from_title?: string | null
  to_team?: string | null; to_title?: string | null; summary?: string; match_confidence?: string; match_reason?: string; status: string; origin?: string
  found_at: string; first_reported?: string; effective_date?: string; sources?: Source[]; source_count?: number; verified?: boolean; historical?: boolean; past?: boolean
}
export type Coach = { row: number; first?: string; last?: string; alma?: string; current?: string; colleges?: string; title?: string; years?: string; nfl?: boolean; nflTeams?: string; nflYears?: string }
export type SidResult = { contacts: { name: string; title: string; email?: string; role?: string; source_url?: string }[]; checkedAt?: string; note?: string; confidence?: string }
export type Sid = Partial<SidResult> & { key: string; team: string; status: string; queuedAt?: string; error?: string; last?: SidResult }
export type ScanRun = {
  startedAt: string; finishedAt?: string; trigger?: string; chain?: number; collected?: number; newItems?: number; relevant?: number; withCandidates?: number; claudeCalls?: number
  newMoves?: number; remaining?: number; errors?: string[]; skips?: Record<string, number>; rejected?: string[]; nameSearch?: string; skippedOld?: number
}
export type State = {
  moves: Move[]; meta: { scanning?: { startedAt: string; stage?: string } | null; lastScan?: ScanRun; runs?: ScanRun[] }; sids: Sid[]; moveTypes: string[]
  roster: { updatedAt: string; source: string; count: number; coaches: Coach[] }; sources?: { footballscoop: string[]; feeds: string[] }; hasKey?: boolean
}
