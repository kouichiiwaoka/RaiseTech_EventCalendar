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

/** 予定の追加・編集で送る項目（backend/README.md「予定のAPI」） */
export type EventInput = {
  title: string
  description: string | null
  allDay: boolean
  start: string
  end: string
  categoryId: number | null
  repeat: Repeat | null
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** エラーの応答の code（validation_error など） */
    readonly code?: string,
    /** 入力の誤り。項目名（repeat.count など）と文言 */
    readonly fields?: Record<string, string>,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** エラーの応答 {"error":{"code","message","fields"}} を読む。読めなければ状態コードだけの ApiError */
async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; fields?: Record<string, string> } }
    const e = body.error
    return new ApiError(e?.message ?? `HTTP ${res.status}`, res.status, e?.code, e?.fields ?? undefined)
  } catch {
    return new ApiError(`HTTP ${res.status}`, res.status)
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

/** ゴミ箱の項目。繰り返し全体は originalStart が null で repeat を持ち、「この予定のみ」で削除した回は originalStart を持つ */
export type TrashItem = CalendarEvent & {
  /** 削除日時（"2026-12-01T10:00:00+09:00"） */
  deletedAt: string
  /** 完全に削除される日（"2026-12-31"） */
  purgeOn: string
}

/** ゴミ箱の予定と回（削除日時の新しい順） */
export function fetchTrash(signal?: AbortSignal) {
  return getJson<TrashItem[]>('/api/trash', signal)
}

/**
 * ゴミ箱の予定を元に戻す。occurrence（回の originalStart）を指定すると「この予定のみ」で削除した回を戻す。
 * ゴミ箱に無ければ 404 の ApiError
 */
export async function restoreEvent(id: number, occurrence?: string | null): Promise<CalendarEvent> {
  const q = occurrence == null ? '' : `?occurrence=${encodeURIComponent(occurrence)}`
  let res: Response
  try {
    res = await fetch(`/api/events/${id}/restore${q}`, { method: 'POST', headers: { Accept: 'application/json' } })
  } catch {
    throw new ApiError('接続できませんでした')
  }
  if (!res.ok) throw await toApiError(res)
  try {
    return (await res.json()) as CalendarEvent
  } catch {
    throw new ApiError('応答を読めませんでした', res.status)
  }
}

export function fetchCategories(signal?: AbortSignal) {
  return getJson<Category[]>('/api/categories', signal)
}

async function sendJson<T>(method: string, path: string, body: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new ApiError('接続できませんでした')
  }
  if (!res.ok) throw await toApiError(res)
  try {
    return (await res.json()) as T
  } catch {
    throw new ApiError('応答を読めませんでした', res.status)
  }
}

/** カテゴリの追加・変更で送る項目（名前と色の両方） */
export type CategoryInput = { name: string; color: string }

/** カテゴリを追加する。入力の誤りは 400、同じ名前は 409 の ApiError（fields 付き） */
export function createCategory(input: CategoryInput) {
  return sendJson<Category>('POST', '/api/categories', input)
}

/** カテゴリを変更する。カテゴリが無ければ 404 の ApiError */
export function updateCategory(id: number, input: CategoryInput) {
  return sendJson<Category>('PUT', `/api/categories/${id}`, input)
}

/** カテゴリを削除する。予定はカテゴリ未設定になる。成功は 204。カテゴリが無ければ 404 の ApiError */
export async function deleteCategory(id: number): Promise<void> {
  let res: Response
  try {
    res = await fetch(`/api/categories/${id}`, { method: 'DELETE', headers: { Accept: 'application/json' } })
  } catch {
    throw new ApiError('接続できませんでした')
  }
  if (!res.ok) throw await toApiError(res)
}

/** 削除で影響する予定の件数（ゴミ箱の予定を除く） */
export function fetchCategoryUsage(id: number, signal?: AbortSignal) {
  return getJson<{ eventCount: number }>(`/api/categories/${id}/usage`, signal)
}

/** 予定を追加する。入力の誤りは 400 の ApiError（fields 付き） */
export function createEvent(input: EventInput) {
  return sendJson<CalendarEvent>('POST', '/api/events', input)
}

/**
 * 予定をゴミ箱へ移す。occurrence（回の originalStart）を指定すると「この予定のみ」、
 * 指定しなければ予定（繰り返し予定は全体）の削除。成功は 204（本文なし）。予定や回が無ければ 404 の ApiError
 */
export async function deleteEvent(id: number, occurrence?: string | null): Promise<void> {
  const q = occurrence == null ? '' : `?occurrence=${encodeURIComponent(occurrence)}`
  let res: Response
  try {
    res = await fetch(`/api/events/${id}${q}`, { method: 'DELETE', headers: { Accept: 'application/json' } })
  } catch {
    throw new ApiError('接続できませんでした')
  }
  if (!res.ok) throw await toApiError(res)
}

/**
 * 予定を変更する。occurrence（回の originalStart）を指定すると「この予定のみ」の変更で、input に repeat を含めない。
 * 指定しなければ予定（繰り返し予定は「すべての予定」）の変更。予定や回が無ければ 404 の ApiError
 */
export function updateEvent(id: number, input: EventInput | Omit<EventInput, 'repeat'>, occurrence?: string | null) {
  const q = occurrence == null ? '' : `?occurrence=${encodeURIComponent(occurrence)}`
  return sendJson<CalendarEvent>('PUT', `/api/events/${id}${q}`, input)
}
