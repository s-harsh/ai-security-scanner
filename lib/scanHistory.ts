import { ScanResult } from '@/types'

// There is no database in this project and the scan Route Handlers are
// stateless serverless functions, so scan history can only honestly persist
// in the browser that ran the scan. This stores completed ScanResults in
// localStorage, most-recent-first, capped at 20 entries.

const STORAGE_KEY = 'secure-scan:history'
const MAX_ENTRIES = 20

export function getScanHistory(): ScanResult[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveScanToHistory(result: ScanResult): void {
  try {
    const existing = getScanHistory()
    const next = [result, ...existing.filter((s) => s.id !== result.id)].slice(0, MAX_ENTRIES)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // localStorage can throw (private browsing, quota exceeded, etc.) —
    // history is a convenience, not a requirement, so fail silently.
  }
}
