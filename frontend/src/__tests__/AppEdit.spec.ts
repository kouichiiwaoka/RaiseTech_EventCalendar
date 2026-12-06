import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import App from '../App.vue'
import type { CalendarEvent, Category } from '../lib/api'

// 予定の編集と、繰り返しの対象範囲の選択（#52、画面設計書 第5〜7章）

// 日本時間 2026-12-05（土）10:00
const now = () => new Date('2026-12-05T01:00:00Z')
const t = (date: string, time: string) => `${date}T${time}:00+09:00`
let categories: Category[]

const meeting: CalendarEvent = {
  id: 2,
  originalStart: null,
  title: '会議',
  description: '資料を持参',
  allDay: false,
  start: t('2026-12-03', '10:00'),
  end: t('2026-12-03', '11:00'),
  categoryId: 1,
  repeat: null,
  modified: false,
}
const weeklyRule = { type: 'weekly' as const, weekdays: ['MO'], endType: 'count' as const, until: null, count: 10 }
/** 毎週月曜の繰り返し（元の予定） */
const weekly: CalendarEvent = {
  id: 10,
  originalStart: null,
  title: '定例',
  description: null,
  allDay: false,
  start: t('2026-11-30', '09:00'),
  end: t('2026-11-30', '09:30'),
  categoryId: null,
  repeat: weeklyRule,
}
const occurrence = (date: string): CalendarEvent => ({
  ...weekly,
  originalStart: t(date, '09:00'),
  start: t(date, '09:00'),
  end: t(date, '09:30'),
  modified: false,
})
/** 毎日の終日の繰り返し */
const dailyAllDay: CalendarEvent = {
  id: 11,
  originalStart: null,
  title: '当番',
  description: null,
  allDay: true,
  start: '2026-12-09',
  end: '2026-12-09',
  categoryId: null,
  repeat: { type: 'daily', weekdays: null, endType: 'count', until: null, count: 2 },
}

type Put = { path: string; occurrence: string | null; body: Record<string, unknown> }
let puts: Put[]
let stored: CalendarEvent[]
let parents: Map<number, CalendarEvent>
let onPut: (put: Put) => Promise<Response> | Response
let onGet: (id: number) => Promise<Response> | Response

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** true なら中断を無視して応答を返す（中断した後に届いた応答を使わないことを確かめるため） */
let ignoreAbort = false
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = ignoreAbort ? undefined : init?.signal
      if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'))
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      Promise.resolve(api(new URL(String(input), 'http://localhost'), init)).then(resolve, reject)
    }),
)

function api(url: URL, init?: RequestInit): Promise<Response> | Response {
  if (url.pathname === '/api/categories') return json(categories)
  if (url.pathname === '/api/trash') return json([])
  const m = url.pathname.match(/^\/api\/events\/(\d+)$/)
  if (m && init?.method === 'PUT') {
    const put = {
      path: url.pathname,
      occurrence: url.searchParams.get('occurrence'),
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    }
    puts.push(put)
    return onPut(put)
  }
  if (m) return onGet(Number(m[1]))
  const from = url.searchParams.get('from')!
  const to = url.searchParams.get('to')!
  return json(stored.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from))
}

/** 保存した内容を一覧へ反映する、正常なPUT */
function savePut(put: Put): Response {
  const id = Number(put.path.split('/').pop())
  const i = stored.findIndex((e) => e.id === id && (put.occurrence == null || e.originalStart === put.occurrence))
  const saved = { ...stored[i]!, ...(put.body as Partial<CalendarEvent>), modified: put.occurrence != null }
  if (i >= 0) stored[i] = saved
  return json(saved)
}

beforeEach(() => {
  categories = [{ id: 1, name: '仕事', color: 'blue' }]
  ignoreAbort = false
  puts = []
  stored = [meeting, occurrence('2026-12-07'), occurrence('2026-12-14'), { ...dailyAllDay, originalStart: '2026-12-09' }]
  parents = new Map([
    [meeting.id, meeting],
    [weekly.id, weekly],
    [dailyAllDay.id, dailyAllDay],
  ])
  onPut = savePut
  onGet = (id) => (parents.has(id) ? json(parents.get(id)) : json({ error: { code: 'not_found' } }, 404))
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const detail = () => screen.getByRole('dialog', { name: (n) => n !== '予定を編集' && n !== '繰り返し予定の編集' })
const form = () => within(screen.getByRole('dialog', { name: '予定を編集' }))
const scope = () => within(screen.getByRole('dialog', { name: '繰り返し予定の編集' }))
const value = (label: string | RegExp) => (form().getByLabelText(label) as HTMLInputElement).value
const esc = () => fireEvent.keyDown(document, { key: 'Escape' })
const getCalls = (id: number) =>
  fetchMock.mock.calls.filter(([u, init]) => String(u) === `/api/events/${id}` && init?.method !== 'PUT').length

/** カレンダーで予定を選び、詳細の「編集」を押す */
async function openEditOf(name: RegExp) {
  render(App, { props: { now } })
  await screen.findByRole('table')
  const button = screen.getByRole('button', { name })
  button.focus()
  await fireEvent.click(button)
  await fireEvent.click(within(detail()).getByRole('button', { name: '編集' }))
  return button
}

describe('単発の予定の編集（MDL-02）', () => {
  it('「編集」で、登録済みの値を初期値に「予定を編集」が開き、詳細は閉じる。繰り返しの欄も表示する', async () => {
    await openEditOf(/^会議、/)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(value(/タイトル/)).toBe('会議')
    expect([value('開始日'), value('開始時刻'), value('終了日'), value('終了時刻')]).toEqual([
      '2026-12-03',
      '10:00',
      '2026-12-03',
      '11:00',
    ])
    expect(value('カテゴリ')).toBe('1')
    expect(value('説明')).toBe('資料を持参')
    expect(value('繰り返し')).toBe('none')
    expect(form().queryByText('この回の予定だけを変更します')).toBeNull()
    expect(document.activeElement).toBe(form().getByLabelText(/タイトル/))
  })

  it('変更して保存すると、全項目を PUT して閉じ、再取得した内容を表示する。id などの応答だけの項目は送らない', async () => {
    await openEditOf(/^会議、/)
    await fireEvent.update(form().getByLabelText(/タイトル/), '定例会議')
    await fireEvent.update(form().getByLabelText('終了時刻'), '12:00')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toEqual([
      {
        path: '/api/events/2',
        occurrence: null,
        body: {
          title: '定例会議',
          description: '資料を持参',
          allDay: false,
          start: t('2026-12-03', '10:00'),
          end: t('2026-12-03', '12:00'),
          categoryId: 1,
          repeat: null,
        },
      },
    ])
    await screen.findByRole('button', { name: /^定例会議、2026年12月3日（木） 10:00〜12:00/ })
  })

  it('単発に繰り返しを付けて保存すると、repeat 付きで PUT し、破棄の確認は出さない', async () => {
    await openEditOf(/^会議、/)
    await fireEvent.update(form().getByLabelText('繰り返し'), 'daily')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]!.body.repeat).toEqual({ type: 'daily', weekdays: null, endType: 'none', until: null, count: null })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('キャンセル・Esc では送らずに閉じる', async () => {
    await openEditOf(/^会議、/)
    await fireEvent.update(form().getByLabelText(/タイトル/), '変更')
    await fireEvent.click(form().getByRole('button', { name: 'キャンセル' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: /^会議、/ }))
    await fireEvent.click(within(detail()).getByRole('button', { name: '編集' }))
    await esc()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(puts).toHaveLength(0)
  })

  it('保存に失敗したら入力を残して上部に知らせ、同じ「保存」で再試行できる', async () => {
    let fail = true
    onPut = (put) => (fail ? json({ error: { code: 'internal_error' } }, 500) : savePut(put))
    await openEditOf(/^会議、/)
    await fireEvent.update(form().getByLabelText(/タイトル/), '再試行')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    expect(await form().findByRole('alert')).toHaveProperty(
      'textContent',
      '保存できませんでした。時間をおいて再度保存してください。',
    )
    expect(value(/タイトル/)).toBe('再試行')
    fail = false
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toHaveLength(2)
    expect(puts[1]!.body.title).toBe('再試行')
  })

  it('保存中は「保存中…」で押せず、閉じられない', async () => {
    let release!: () => void
    onPut = (put) => new Promise((r) => (release = () => r(savePut(put))))
    await openEditOf(/^会議、/)
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    const saving = form().getByRole('button', { name: '保存中…' }) as HTMLButtonElement
    expect(saving.disabled).toBe(true)
    await esc()
    expect(form().getByRole('button', { name: 'キャンセル' })).toHaveProperty('disabled', true)
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toHaveLength(1)
  })

  it('サーバーの入力の誤りは該当する欄に表示する（編集中に削除されたカテゴリ）', async () => {
    onPut = () =>
      json({ error: { code: 'validation_error', fields: { categoryId: 'カテゴリが見つかりません。' } } }, 400)
    await openEditOf(/^会議、/)
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    expect(await form().findByText('カテゴリが見つかりません。')).toBeTruthy()
    expect(document.activeElement).toBe(form().getByLabelText('カテゴリ'))
  })

  it('編集中に予定が削除されていた（404）場合は、削除された旨を表示する', async () => {
    onPut = () => json({ error: { code: 'not_found' } }, 404)
    await openEditOf(/^会議、/)
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    expect(await form().findByRole('alert')).toHaveProperty('textContent', 'この予定は削除されたため保存できません。')
  })

  it('編集中に定期更新で一覧が変わっても、入力内容は変えない', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openEditOf(/^会議、/)
    await fireEvent.update(form().getByLabelText(/タイトル/), '入力中')
    stored[0] = { ...meeting, title: '他所で変更' }
    const before = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    expect(value(/タイトル/)).toBe('入力中')
  })
})

describe('繰り返し予定の対象範囲の選択（MDL-03）', () => {
  it('繰り返しの回の「編集」で、詳細の上に範囲の選択を開く。初期は「この予定のみ」', async () => {
    await openEditOf(/^定例、2026年12月7日/)
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    const only = scope().getByLabelText('この予定のみ') as HTMLInputElement
    expect(only.checked).toBe(true)
    expect(document.activeElement).toBe(only)
  })

  it('キャンセル・Esc で詳細へ戻り（詳細は開いたまま）、「編集」へ入力位置を戻す', async () => {
    await openEditOf(/^定例、2026年12月7日/)
    await fireEvent.click(scope().getByRole('button', { name: 'キャンセル' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(document.activeElement).toBe(within(detail()).getByRole('button', { name: '編集' }))
    await fireEvent.click(within(detail()).getByRole('button', { name: '編集' }))
    await esc()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(detail()).getByRole('heading', { name: '定例' })).toBeTruthy()
    expect(puts).toHaveLength(0)
  })

  it('範囲の選択の外側を押しても詳細は閉じず、重なっている間の詳細は操作できない', async () => {
    await openEditOf(/^定例、2026年12月7日/)
    const overlay = screen.getByTestId('modal-overlay')
    await fireEvent.mouseDown(overlay)
    await fireEvent.click(overlay)
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(overlay.querySelector('.dialog')!.hasAttribute('inert')).toBe(true)
    await fireEvent.click(scope().getByRole('button', { name: 'キャンセル' }))
    expect(overlay.querySelector('.dialog')!.hasAttribute('inert')).toBe(false)
  })

  it('範囲の選択の間に定期更新で予定の削除が分かったら、範囲の選択を閉じて削除を表示する', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await openEditOf(/^定例、2026年12月7日/)
    stored = stored.filter((e) => e.id !== weekly.id)
    parents.delete(weekly.id)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '繰り返し予定の編集' })).toBeNull())
    expect(within(detail()).getByText('この予定は削除されました')).toBeTruthy()
    expect(document.activeElement).toBe(within(detail()).getByRole('button', { name: '閉じる' }))
  })
})

describe('「この予定のみ」の編集', () => {
  it('注記を出して繰り返しの欄を隠し、別の曜日へ移して保存すると、occurrence 付きで repeat なしの PUT を送る', async () => {
    await openEditOf(/^定例、2026年12月7日/)
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    expect(form().getByText('この回の予定だけを変更します')).toBeTruthy()
    expect(form().queryByLabelText('繰り返し')).toBeNull()
    expect(value('開始日')).toBe('2026-12-07')
    await fireEvent.change(form().getByLabelText('開始日'), { target: { value: '2026-12-08' } })
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toHaveLength(1)
    expect(puts[0]!.occurrence).toBe(t('2026-12-07', '09:00'))
    expect(puts[0]!.body).not.toHaveProperty('repeat')
    expect(puts[0]!.body).toMatchObject({ start: t('2026-12-08', '09:00'), end: t('2026-12-08', '09:30') })
    // + を %2B にエンコードして送る
    const putUrl = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')![0]
    expect(String(putUrl)).toBe('/api/events/10?occurrence=2026-12-07T09%3A00%3A00%2B09%3A00')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('終日の回は日付で occurrence を指定する', async () => {
    await openEditOf(/^当番、/)
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    await fireEvent.update(form().getByLabelText(/タイトル/), '当番（交代）')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]!.occurrence).toBe('2026-12-09')
    expect(puts[0]!.body).toMatchObject({ allDay: true, start: '2026-12-09', end: '2026-12-09' })
  })

  it('隠している繰り返しの欄の誤りが返った場合は、上部に失敗を表示する', async () => {
    onPut = () => json({ error: { code: 'validation_error', fields: { repeat: '変更できません。' } } }, 400)
    await openEditOf(/^定例、2026年12月7日/)
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    expect(await form().findByRole('alert')).toHaveProperty(
      'textContent',
      '保存できませんでした。時間をおいて再度保存してください。',
    )
  })

  it('回が削除されていた（404）場合は、削除された旨を表示する', async () => {
    onPut = () => json({ error: { code: 'not_found' } }, 404)
    await openEditOf(/^定例、2026年12月7日/)
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    expect(await form().findByRole('alert')).toHaveProperty('textContent', 'この予定は削除されたため保存できません。')
  })
})

describe('「すべての予定」の編集', () => {
  async function openAll() {
    await openEditOf(/^定例、2026年12月14日/)
    await fireEvent.click(scope().getByLabelText('すべての予定'))
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    await screen.findByRole('dialog', { name: '予定を編集' })
  }

  it('元の予定を取得し、初回の日時と繰り返し規則を初期値にする', async () => {
    await openAll()
    expect(value('開始日')).toBe('2026-11-30')
    expect(value('開始時刻')).toBe('09:00')
    expect(value('繰り返し')).toBe('weekly')
    expect(value('繰り返しの回数')).toBe('10')
    expect(form().queryByText('この回の予定だけを変更します')).toBeNull()
  })

  it('何も変えない・タイトルだけ変えた場合は、確認を出さずに occurrence なしで PUT する', async () => {
    await openAll()
    await fireEvent.update(form().getByLabelText(/タイトル/), '週次定例')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(puts).toHaveLength(1)
    expect(puts[0]).toMatchObject({ path: '/api/events/10', occurrence: null })
    expect(puts[0]!.body).toMatchObject({ title: '週次定例', start: t('2026-11-30', '09:00'), repeat: weeklyRule })
  })

  it('開始日時を変えると破棄の確認を出す。キャンセル・Esc で入力を残して戻り、「保存する」で1回だけ送る', async () => {
    let release!: () => void
    onPut = (put) => new Promise((r) => (release = () => r(savePut(put))))
    await openAll()
    // 開始の欄は change で受ける（長さを保って終了も動かすため）
    await fireEvent.change(form().getByLabelText('開始時刻'), { target: { value: '10:00' } })
    await fireEvent.update(form().getByLabelText(/タイトル/), '時刻変更')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    const confirm = screen.getByRole('alertdialog')
    expect(confirm.textContent).toContain('個別に変更・削除した回がある場合、その内容が元に戻ります')
    expect(confirm.textContent).toContain('ゴミ箱にあるこの繰り返しの回も復元できなくなります')
    expect(document.activeElement).toBe(within(confirm).getByRole('button', { name: 'キャンセル' }))

    await fireEvent.click(within(confirm).getByRole('button', { name: 'キャンセル' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(value(/タイトル/)).toBe('時刻変更')
    expect(document.activeElement).toBe(form().getByRole('button', { name: '保存' }))

    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await esc()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('dialog', { name: '予定を編集' })).toBeTruthy()
    expect(value('開始時刻')).toBe('10:00')
    expect(puts).toHaveLength(0)

    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '保存する' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(form().getByRole('button', { name: '保存中…' })).toHaveProperty('disabled', true)
    await fireEvent.click(form().getByRole('button', { name: '保存中…' }))
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toHaveLength(1)
    expect(puts[0]!.body).toMatchObject({ start: t('2026-11-30', '10:00'), title: '時刻変更' })
  })

  it('「保存する」の後に保存に失敗したら、入力位置を「保存」へ置く', async () => {
    onPut = () => json({ error: { code: 'internal_error' } }, 500)
    await openAll()
    await fireEvent.update(form().getByLabelText('繰り返しの回数'), '5')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '保存する' }))
    await form().findByRole('alert')
    await waitFor(() => expect(document.activeElement).toBe(form().getByRole('button', { name: '保存' })))
  })

  it('繰り返し規則を変えた場合も確認を出す', async () => {
    await openAll()
    await fireEvent.update(form().getByLabelText('繰り返しの回数'), '5')
    await fireEvent.click(form().getByRole('button', { name: '保存' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
  })

  it('元の予定の取得に失敗したら（500・404）範囲の選択に表示し、もう一度「次へ」で開ける', async () => {
    let status = 500
    onGet = (id) => (status === 200 ? json(parents.get(id)) : json({ error: { code: 'x' } }, status))
    await openEditOf(/^定例、2026年12月7日/)
    await fireEvent.click(scope().getByLabelText('すべての予定'))
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    expect(await scope().findByRole('alert')).toHaveProperty('textContent', '予定を読み込めませんでした。')
    status = 404
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    await waitFor(() => expect(scope().getByRole('button', { name: '次へ' })).toHaveProperty('disabled', false))
    expect(scope().getByRole('alert').textContent).toBe('予定を読み込めませんでした。')
    status = 200
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    expect(await screen.findByRole('dialog', { name: '予定を編集' })).toBeTruthy()
  })

  it('取得中は「次へ」を押せず、キャンセルした後に応答が届いても編集を開かない', async () => {
    ignoreAbort = true
    let release!: () => void
    onGet = (id) => new Promise((r) => (release = () => r(json(parents.get(id)))))
    await openEditOf(/^定例、2026年12月7日/)
    await fireEvent.click(scope().getByLabelText('すべての予定'))
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    expect(scope().getByRole('button', { name: '次へ' })).toHaveProperty('disabled', true)
    const calls = getCalls(10)
    await fireEvent.click(scope().getByRole('button', { name: '次へ' }))
    expect(getCalls(10)).toBe(calls)
    await fireEvent.click(scope().getByRole('button', { name: 'キャンセル' }))
    release()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('dialog', { name: '予定を編集' })).toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})
