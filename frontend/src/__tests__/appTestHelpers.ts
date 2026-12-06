import { afterEach, beforeEach, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/vue'
import App from '../App.vue'
import type { CalendarEvent, Category } from '../lib/api'

// App の画面テスト（App.spec.ts・AppRefresh.spec.ts・AppDetail.spec.ts・AppAdd.spec.ts）の共通の準備。
// テストではないため expect を置かない。各 spec は describe の外（ファイルの先頭）で setupAppTest() を呼ぶ。
// 呼ばないと fetch が差し替わらず、handler も未設定のままになる。

// 日本時間 2026-12-05（土）10:00
export const now = () => new Date('2026-12-05T01:00:00Z')

export const categories: Category[] = [{ id: 1, name: '仕事', color: 'blue' }]

export function makeEvent(id: number, title: string, start: string, end: string, categoryId: number | null = null): CalendarEvent {
  return {
    id,
    originalStart: null,
    title,
    description: null,
    allDay: !start.includes('T'),
    start,
    end,
    categoryId,
  }
}
export const t = (date: string, time: string) => `${date}T${time}:00+09:00`

export const sampleEvents: CalendarEvent[] = [
  makeEvent(1, '出張', '2026-12-01', '2026-12-02', 1),
  makeEvent(2, '会議', t('2026-12-03', '10:00'), t('2026-12-03', '11:00'), 1),
  makeEvent(3, '夜勤', t('2026-12-04', '22:00'), t('2026-12-05', '02:00')),
  makeEvent(4, '朝会', t('2026-12-05', '09:00'), t('2026-12-05', '09:30')),
  makeEvent(5, '昼食', t('2026-12-05', '12:00'), t('2026-12-05', '13:00')),
  makeEvent(6, '買い物', t('2026-12-05', '15:00'), t('2026-12-05', '16:00')),
]

export type Handler = (url: URL, init?: RequestInit) => Promise<Response> | Response
let handler: Handler
/** API の応答を差し替える（import した変数には代入できないため関数にしている） */
export const setHandler = (h: Handler) => {
  handler = h
}
// 本物の fetch と同じく、signal が中断されたら AbortError で失敗させる
export const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal
      if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'))
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      Promise.resolve(handler(new URL(String(input), 'http://localhost'), init)).then(resolve, reject)
    }),
)

export const lastSignal = () => fetchMock.mock.calls[fetchMock.mock.calls.length - 1]![1]!.signal!

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 期間に重なる予定を返す、正常なAPI */
export function okApi(events: CalendarEvent[] = sampleEvents): Handler {
  return (url) => {
    if (url.pathname === '/api/categories') return json(categories)
    const from = url.searchParams.get('from')!
    const to = url.searchParams.get('to')!
    return json(events.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from))
  }
}

/** fetch の差し替えと後片付けを、ファイル全体のフックとして登録する（describe の外で呼ぶ） */
export function setupAppTest() {
  beforeEach(() => {
    handler = okApi()
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
}

export function renderApp() {
  return render(App, { props: { now } })
}

export const heading = () => screen.getByRole('heading', { level: 1 }).textContent
export const eventUrls = () =>
  fetchMock.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((u) => u.pathname === '/api/events')
    .map((u) => `${u.searchParams.get('from')}~${u.searchParams.get('to')}`)
