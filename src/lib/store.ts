import { useCallback, useSyncExternalStore } from 'react'
import type { ObjectRecord } from './types'

/**
 * A tiny localStorage-backed store.
 *
 * This is deliberately a module-level singleton rather than per-component
 * `useState`: the lightbox is read by the nav badge, the results grid, the
 * object page, the studio and the lightbox view at the same time, and those must
 * all see one value. `storage` events only fire for *other* documents, so
 * same-tab consumers need an in-process subscription to stay in sync.
 */
function createPersistedStore<T>(key: string, initial: T) {
  let value: T = read()
  const listeners = new Set<() => void>()

  function read(): T {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  }

  function emit() {
    for (const l of listeners) l()
  }

  // Another tab writing the same key updates this one too.
  if (typeof addEventListener === 'function') {
    addEventListener('storage', (e: StorageEvent) => {
      if (e.key !== key) return
      value = read()
      emit()
    })
  }

  return {
    get: () => value,
    set(next: T | ((prev: T) => T)) {
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(value) : next
      if (resolved === value) return
      value = resolved
      try {
        localStorage.setItem(key, JSON.stringify(value))
      } catch {
        /* quota exceeded — carry on in memory */
      }
      emit()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export interface LightboxItem {
  id: string
  title?: string
  creator?: string
  date?: string
  objectNumber?: string
  iiifId?: string
  addedAt: number
}

const lightboxStore = createPersistedStore<LightboxItem[]>('rijks.lightbox.v1', [])

function toItem(r: ObjectRecord): LightboxItem {
  return {
    id: r.id,
    title: r.title,
    creator: r.creators?.[0]?.label,
    date: r.date,
    objectNumber: r.objectNumber,
    iiifId: r.iiifId,
    addedAt: Date.now(),
  }
}

/** The user's saved selection — a working set they can export or batch-transform. */
export function useLightbox() {
  const items = useSyncExternalStore(lightboxStore.subscribe, lightboxStore.get, lightboxStore.get)

  const has = useCallback((id: string) => items.some((i) => i.id === id), [items])

  const toggle = useCallback((record: ObjectRecord) => {
    lightboxStore.set((prev) => (prev.some((i) => i.id === record.id) ? prev.filter((i) => i.id !== record.id) : [...prev, toItem(record)]))
  }, [])

  const remove = useCallback((id: string) => {
    lightboxStore.set((prev) => prev.filter((i) => i.id !== id))
  }, [])

  const clear = useCallback(() => lightboxStore.set([]), [])

  const addMany = useCallback((records: ObjectRecord[]) => {
    lightboxStore.set((prev) => {
      const seen = new Set(prev.map((i) => i.id))
      const additions = records.filter((r) => r.id && !seen.has(r.id)).map(toItem)
      return additions.length ? [...prev, ...additions] : prev
    })
  }, [])

  return { items, has, toggle, remove, clear, addMany }
}

export interface HistoryEntry {
  label: string
  search: string
  total: number
  at: number
}

const historyStore = createPersistedStore<HistoryEntry[]>('rijks.history.v1', [])

/** Recent searches, so an expensive query can be re-run with one click. */
export function useSearchHistory() {
  const entries = useSyncExternalStore(historyStore.subscribe, historyStore.get, historyStore.get)

  const record = useCallback((label: string, search: string, total: number) => {
    historyStore.set((prev) => {
      // Re-running the same search should refresh its position, not duplicate it.
      if (prev[0]?.search === search && prev[0]?.total === total) return prev
      return [{ label, search, total, at: Date.now() }, ...prev.filter((e) => e.search !== search)].slice(0, 25)
    })
  }, [])

  const clear = useCallback(() => historyStore.set([]), [])

  return { entries, record, clear }
}
