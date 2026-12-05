// APIの呼び出し（backend/README.md「予定のAPI」「カテゴリのAPI」）。
// 予定の start・end は、時刻付きなら "2026-12-03T10:00:00+09:00"、終日なら "2026-12-03"（end は最終日を含む）。

export type Repeat = {
  type: 'daily' | 'weekly' | 'monthly' | 'yearly'
  /** weekly のみ。SU〜SA を日曜から順に */
  weekdays: string[] | null
  endType: 'none' | 'until' | 'count'
  until: string | null
  count: number | null
}

export type CalendarEvent = {
  id: number
  originalStart: string | null
  title: string
  description: string | null
  allDay: boolean
  start: string
  end: string
  categoryId: number | null
  /** 繰り返しの規則。繰り返さない予定は null */
  repeat?: Repeat | null
  /** 「この予定のみ」で変更した回なら true */
  modified?: boolean
}

export type Category = {
  id: number
  name: string
  color: string
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { headers: { Accept: 'application/json' }, signal })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError('接続できませんでした')
  }
  if (!res.ok) {
    throw new ApiError(`HTTP ${res.status}`, res.status)
  }
  return (await res.json()) as T
}

/** from〜to（日付 "YYYY-MM-DD"、両端を含む）に重なる予定と繰り返しの各回 */
export function fetchEvents(from: string, to: string, signal?: AbortSignal) {
  const q = new URLSearchParams({ from, to })
  return getJson<CalendarEvent[]>(`/api/events?${q}`, signal)
}

/** 予定1件（繰り返し予定は初回の日時と規則）。ゴミ箱の予定・存在しない予定は 404 の ApiError */
export function fetchEvent(id: number, signal?: AbortSignal) {
  return getJson<CalendarEvent>(`/api/events/${id}`, signal)
}

/** ゴミ箱の予定と回 */
export function fetchTrash(signal?: AbortSignal) {
  return getJson<CalendarEvent[]>('/api/trash', signal)
}

export function fetchCategories(signal?: AbortSignal) {
  return getJson<Category[]>('/api/categories', signal)
}
