import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import App from '../App.vue'
import type { CalendarEvent, Category } from '../lib/api'

// 予定の削除と、繰り返しの対象範囲の選択（#57、画面設計書 第7.3節 MDL-05）

// 日本時間 2026-12-05（土）10:00
const now = () => new Date('2026-12-05T01:00:00Z')
const t = (date: string, time: string) => `${date}T${time}:00+09:00`
const categories: Category[] = [{ id: 1, name: '仕事', color: 'blue' }]

const meeting: CalendarEvent = {
  id: 2,
  originalStart: null,
  title: '会議',
  description: null,
  allDay: false,
  start: t('2026-12-03', '10:00'),
  end: t('2026-12-03', '11:00'),
  categoryId: 1,
  repeat: null,
  modified: false,
}
const weekly: CalendarEvent = {
  id: 10,
  originalStart: null,
  title: '定例',
  description: null,
  allDay: false,
  start: t('2026-11-30', '09:00'),
  end: t('2026-11-30', '09:30'),
  categoryId: null,
  repeat: { type: 'weekly', weekdays: ['MO'], endType: 'count', until: null, count: 10 },
}
const occurrence = (date: string): CalendarEvent => ({
  ...weekly,
  originalStart: t(date, '09:00'),
  start: t(date, '09:00'),
  end: t(date, '09:30'),
  modified: false,
})
const dailyAllDay: CalendarEvent = {
  id: 11,
  originalStart: '2026-12-09',
  title: '当番',
  description: null,
  allDay: true,
  start: '2026-12-09',
  end: '2026-12-09',
  categoryId: null,
  repeat: { type: 'daily', weekdays: null, endType: 'count', until: null, count: 2 },
}

type Del = { path: string; occurrence: string | null; search: string }
let dels: Del[]
let stored: CalendarEvent[]
let onDelete: (del: Del) => Promise<Response> | Response
let failList = false

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 正常な削除。一覧から消す */
function removeDel(del: Del): Response {
  const id = Number(del.path.split('/').pop())
  stored = stored.filter((e) => !(e.id === id && (del.occurrence == null || e.originalStart === del.occurrence)))
  return new Response(null, { status: 204 })
}

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input, init) => {
  const url = new URL(String(input), 'http://localhost')
  if (url.pathname === '/api/categories') return json(categories)
  if (url.pathname === '/api/trash') return json([])
  const m = url.pathname.match(/^\/api\/events\/(\d+)$/)
  if (m && init?.method === 'DELETE') {
    const del = { path: url.pathname, occurrence: url.searchParams.get('occurrence'), search: url.search }
    dels.push(del)
    return onDelete(del)
  }
  if (m) {
    const id = Number(m[1])
    const ev = stored.find((e) => e.id === id)
    return ev ? json(id === weekly.id ? weekly : ev) : json({ error: { code: 'not_found' } }, 404)
  }
  if (failList) return json({ error: { code: 'internal' } }, 500)
  const from = url.searchParams.get('from')!
  const to = url.searchParams.get('to')!
  return json(stored.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from))
})

beforeEach(() => {
  dels = []
  failList = false
  stored = [meeting, occurrence('2026-12-07'), occurrence('2026-12-14'), dailyAllDay]
  onDelete = removeDel
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const detail = () => screen.getByRole('dialog', { name: (n) => n !== '予定の削除' })
const confirm = () => within(screen.getByRole('dialog', { name: '予定の削除' }))
const esc = () => fireEvent.keyDown(document, { key: 'Escape' })

/** カレンダーで予定を選び、詳細の「削除」を押す */
async function openDeleteOf(name: RegExp) {
  render(App, { props: { now } })
  await screen.findByRole('table')
  const button = screen.getByRole('button', { name })
  button.focus()
  await fireEvent.click(button)
  await fireEvent.click(within(detail()).getByRole('button', { name: '削除' }))
  return button
}

describe('単発の予定の削除（MDL-05）', () => {
  it('タイトル・日時・ゴミ箱の文言を表示し、範囲の選択は出さない。詳細は残り、操作できない', async () => {
    await openDeleteOf(/^会議、/)
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(confirm().getByText('会議')).toBeTruthy()
    expect(confirm().getByTestId('delete-when').textContent).toBe('2026年12月3日（木） 10:00〜11:00')
    expect(confirm().getByText('削除した予定はゴミ箱に移り、30日後に完全に削除されます。')).toBeTruthy()
    expect(confirm().queryByRole('radio')).toBeNull()
    expect(document.activeElement).toBe(confirm().getByRole('button', { name: '削除' }))
    expect(screen.getByTestId('modal-overlay').querySelector('.dialog')!.hasAttribute('inert')).toBe(true)
  })

  it('送信中に削除が分かった後で送信が失敗したら、再試行させずに削除確認を閉じて削除を表示する', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let resolve!: (r: Response) => void
    onDelete = () => new Promise<Response>((r) => (resolve = r))
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    stored = stored.filter((e) => e.id !== meeting.id)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(within(detail()).queryByText('この予定は削除されました')).toBeTruthy())
    resolve(json({ error: { code: 'internal' } }, 500))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '予定の削除' })).toBeNull())
    expect(screen.queryByText('削除できませんでした。')).toBeNull()
  })

  it('確認中に詳細の予定が差し替わっても、開いた時点の対象を表示して送る', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openDeleteOf(/^会議、/)
    // 別の場所で、期間の外へ移して繰り返しに変えられた
    stored = stored.map((e) =>
      e.id === meeting.id
        ? { ...e, start: t('2027-01-04', '10:00'), end: t('2027-01-04', '11:00'), repeat: weekly.repeat }
        : e,
    )
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(within(detail()).getByTestId('detail-when').textContent).toContain('2027年1月4日'))
    expect(confirm().getByTestId('delete-when').textContent).toBe('2026年12月3日（木） 10:00〜11:00')
    expect(confirm().queryByText('繰り返しのすべての予定を削除します。')).toBeNull()
  })

  it('成功後は、詳細を開く前に入力位置があった要素へ戻す', async () => {
    render(App, { props: { now } })
    await screen.findByRole('table')
    const today = screen.getByRole('button', { name: '今日' })
    today.focus()
    await fireEvent.click(screen.getByRole('button', { name: /^会議、/ }))
    await fireEvent.click(within(detail()).getByRole('button', { name: '削除' }))
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(today)
  })

  it('「削除」で occurrence なしで DELETE し、ダイアログと詳細を閉じて一覧から消す', async () => {
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(dels).toEqual([{ path: '/api/events/2', occurrence: null, search: '' }])
    await waitFor(() => expect(screen.queryByRole('button', { name: /^会議、/ })).toBeNull())
  })

  it('キャンセル・Esc では送らずに詳細へ戻り、「削除」へ入力位置を戻す', async () => {
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: 'キャンセル' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(document.activeElement).toBe(within(detail()).getByRole('button', { name: '削除' }))
    await fireEvent.click(within(detail()).getByRole('button', { name: '削除' }))
    await esc()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(document.activeElement).toBe(within(detail()).getByRole('button', { name: '削除' }))
    expect(dels).toHaveLength(0)
  })

  it('削除確認の外側を押しても閉じない', async () => {
    await openDeleteOf(/^会議、/)
    const overlay = screen.getByTestId('modal-overlay')
    await fireEvent.mouseDown(overlay)
    await fireEvent.click(overlay)
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
  })

  it('失敗したら「削除できませんでした。」を出し、予定は表示したまま。もう一度押すと削除できる', async () => {
    onDelete = () => json({ error: { code: 'internal', message: 'x' } }, 500)
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    expect(await confirm().findByRole('alert')).toHaveProperty('textContent', '削除できませんでした。')
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^会議、/ })).toBeTruthy()
    onDelete = removeDel
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(dels).toHaveLength(2)
  })

  it('接続に失敗しても同じ表示で、再試行できる', async () => {
    let first = true
    onDelete = (del) => {
      if (first) {
        first = false
        throw new TypeError('network')
      }
      return removeDel(del)
    }
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await confirm().findByText('削除できませんでした。')
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('送信中は「削除中…」で押せず、キャンセル・Esc も受けない。連打しても1回だけ送る', async () => {
    let resolve!: (r: Response) => void
    onDelete = () => new Promise<Response>((r) => (resolve = r))
    await openDeleteOf(/^会議、/)
    const button = confirm().getByRole('button', { name: '削除' })
    await fireEvent.click(button)
    await fireEvent.click(button)
    expect(button.textContent?.trim()).toBe('削除中…')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect((confirm().getByRole('button', { name: 'キャンセル' }) as HTMLButtonElement).disabled).toBe(true)
    await esc()
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(dels).toHaveLength(1)
    resolve(removeDel(dels[0]!))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('404（既に削除済み）なら、削除確認を閉じて詳細に「この予定は削除されました」を出す', async () => {
    onDelete = () => {
      stored = stored.filter((e) => e.id !== meeting.id)
      return json({ error: { code: 'not_found' } }, 404)
    }
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '予定の削除' })).toBeNull())
    expect(within(detail()).getByText('この予定は削除されました')).toBeTruthy()
    expect((within(detail()).getByRole('button', { name: '削除' }) as HTMLButtonElement).disabled).toBe(true)
    expect(document.activeElement).toBe(within(detail()).getByRole('button', { name: '閉じる' }))
  })

  it('削除後の一覧の再取得に失敗したら、ダイアログは閉じ、最新でない旨を表示する', async () => {
    await openDeleteOf(/^会議、/)
    failList = true
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByText(/最新の予定を取得できませんでした/)
  })

  it('削除確認の間に定期更新で予定の削除が分かったら、削除確認を閉じて削除を表示する', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openDeleteOf(/^会議、/)
    stored = stored.filter((e) => e.id !== meeting.id)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '予定の削除' })).toBeNull())
    expect(within(detail()).getByText('この予定は削除されました')).toBeTruthy()
  })

  it('送信中に定期更新で予定が消えても、削除確認を閉じず、成功の応答で両方を閉じる', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let resolve!: (r: Response) => void
    onDelete = () => new Promise<Response>((r) => (resolve = r))
    await openDeleteOf(/^会議、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    removeDel(dels[0]!)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(within(detail()).queryByText('この予定は削除されました')).toBeTruthy())
    expect(screen.getByRole('dialog', { name: '予定の削除' })).toBeTruthy()
    resolve(new Response(null, { status: 204 }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('繰り返し予定の削除（MDL-05、F-12）', () => {
  it('選んだ回の日時と、初期選択「この予定のみ」を表示する', async () => {
    await openDeleteOf(/^定例、2026年12月7日/)
    expect(confirm().getByTestId('delete-when').textContent).toBe('2026年12月7日（月） 9:00〜9:30')
    expect(confirm().queryByText('繰り返しのすべての予定を削除します。')).toBeNull()
    expect((confirm().getByRole('radio', { name: 'この予定のみ' }) as HTMLInputElement).checked).toBe(true)
    expect(document.activeElement).toBe(confirm().getByRole('radio', { name: 'この予定のみ' }))
  })

  it('「この予定のみ」は occurrence 付きで DELETE し、その回だけが消える（+ はエンコードする）', async () => {
    await openDeleteOf(/^定例、2026年12月7日/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(dels).toEqual([
      { path: '/api/events/10', occurrence: t('2026-12-07', '09:00'), search: '?occurrence=2026-12-07T09%3A00%3A00%2B09%3A00' },
    ])
    await waitFor(() => expect(screen.queryByRole('button', { name: /^定例、2026年12月7日/ })).toBeNull())
    expect(screen.getByRole('button', { name: /^定例、2026年12月14日/ })).toBeTruthy()
  })

  it('終日の回は occurrence に日付を送る', async () => {
    await openDeleteOf(/^当番、/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(dels).toHaveLength(1))
    expect(dels[0]!.occurrence).toBe('2026-12-09')
  })

  it('「すべての予定」は occurrence なしで DELETE し、ほかの回も消える', async () => {
    await openDeleteOf(/^定例、2026年12月7日/)
    await fireEvent.click(confirm().getByRole('radio', { name: 'すべての予定' }))
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(dels).toEqual([{ path: '/api/events/10', occurrence: null, search: '' }])
    await waitFor(() => expect(screen.queryByRole('button', { name: /^定例、/ })).toBeNull())
  })

  it('失敗した後に範囲を切り替えて再送できる', async () => {
    onDelete = () => json({ error: { code: 'internal' } }, 500)
    await openDeleteOf(/^定例、2026年12月7日/)
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await confirm().findByText('削除できませんでした。')
    onDelete = removeDel
    await fireEvent.click(confirm().getByRole('radio', { name: 'すべての予定' }))
    await fireEvent.click(confirm().getByRole('button', { name: '削除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(dels.map((d) => d.occurrence)).toEqual([t('2026-12-07', '09:00'), null])
  })
})
