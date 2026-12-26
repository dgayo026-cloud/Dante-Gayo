/** Panel lateral que reproduce los eventos o clips que sostienen una cifra. Lo completa el módulo de datos. */
import type { Id, MatchEvent } from '@/api/types'

export interface EvidenceRequest { title: string; event_ids?: Id[]; events?: MatchEvent[]; clip_ids?: Id[] }
export function EvidenceDrawer(_: { request: EvidenceRequest | null; onClose: () => void }) { return null }
