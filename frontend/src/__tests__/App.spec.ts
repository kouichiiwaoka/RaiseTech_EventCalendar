import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import App from '../App.vue'
import type { CalendarEvent, Category } from '../lib/api'

// 日本時間 2026-12-05（土）10:00
const now = () => new Date('2026-12-05T01:00:00Z')

const categories: Category[] = [{ id: 1, name: '仕事', color: 'blue' }]

function makeEvent(id: number, title: string, start: string, end: string, categoryId: number | null = null): CalendarEvent {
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
const t = (date: string, time: string) => `${date}T${time}:00+09:00`

const sampleEvents: CalendarEvent[] = [
  makeEvent(1, '出張', '2026-12-01', '2026-12-02', 1),
  makeEvent(2, '会議', t('2026-12-03', '10:00'), t('2026-12-03', '11:00'), 1),
  makeEvent(3, '夜勤', t('2026-12-04', '22:00'), t('2026-12-05', '02:00')),
  makeEvent(4, '朝会', t('2026-12-05', '09:00'), t('2026-12-05', '09:30')),
  makeEvent(5, '昼食', t('2026-12-05', '12:00'), t('2026-12-05', '13:00')),
  makeEvent(6, '買い物', t('2026-12-05', '15:00'), t('2026-12-05', '16:00')),
]

type Handler = (url: URL, init?: RequestInit) => Promise<Response> | Response
let handler: Handler
// 本物の fetch と同じく、signal が中断されたら AbortError で失敗させる
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal
      if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'))
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      Promise.resolve(handler(new URL(String(input), 'http://localhost'), init)).then(resolve, reject)
    }),
)

const lastSignal = () => fetchMock.mock.calls[fetchMock.mock.calls.length - 1]![1]!.signal!

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 期間に重なる予定を返す、正常なAPI */
function okApi(events: CalendarEvent[] = sampleEvents): Handler {
  return (url) => {
    if (url.pathname === '/api/categories') return json(categories)
    const from = url.searchParams.get('from')!
    const to = url.searchParams.get('to')!
    return json(events.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from))
  }
}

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

function renderApp() {
  return render(App, { props: { now } })
}

const heading = () => screen.getByRole('heading', { level: 1 }).textContent
const eventUrls = () =>
  fetchMock.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((u) => u.pathname === '/api/events')
    .map((u) => `${u.searchParams.get('from')}~${u.searchParams.get('to')}`)

describe('カレンダー画面の土台', () => {
  it('起動時は今日を含む月の月表示で、今日を強調する', async () => {
    const { container } = renderApp()
    await screen.findByRole('table')
    expect(heading()).toBe('2026年12月')
    expect(screen.getByRole('button', { name: '月' }).getAttribute('aria-pressed')).toBe('true')
    const today = container.querySelector('[aria-current="date"]')
    expect(today?.textContent?.trim()).toBe('5')
    expect(container.querySelectorAll('[aria-current="date"]')).toHaveLength(1)
  })

  it('月表示の格子は日曜始まりで、前後の月の日付を薄く表示する', async () => {
    const { container } = renderApp()
    await screen.findByRole('table')
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['日', '月', '火', '水', '木', '金', '土'])
    expect(container.querySelectorAll('tbody tr')).toHaveLength(5)
    expect(container.querySelector('[data-date="2026-11-29"]')?.classList).toContain('outside')
    expect(container.querySelector('[data-date="2026-12-1"]')?.classList).not.toContain('outside')
    expect(container.querySelector('[data-date="2027-1-2"]')?.classList).toContain('outside')
  })

  it('「>」「<」で月を移動する', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    expect(heading()).toBe('2027年1月')
    await fireEvent.click(screen.getByRole('button', { name: '前の期間' }))
    await fireEvent.click(screen.getByRole('button', { name: '前の期間' }))
    expect(heading()).toBe('2026年11月')
  })

  it('週・日に切り替えると期間の表示が変わり、時間軸を表示する', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    expect(heading()).toBe('2026年11月29日〜12月5日')
    expect(screen.getByRole('button', { name: '週' }).getAttribute('aria-pressed')).toBe('true')
    await screen.findByTestId('time-scroller')
    expect(screen.queryByRole('table')).toBeNull()

    await fireEvent.click(screen.getByRole('button', { name: '日' }))
    expect(heading()).toBe('2026年12月5日（土）')
  })

  it('週表示で4回「>」を押すと年をまたぐ週になる', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    for (let i = 0; i < 4; i++) {
      await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    }
    expect(heading()).toBe('2026年12月27日〜2027年1月2日')
  })

  it('「今日」は表示の種類を変えずに今日を含む期間へ戻る', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await fireEvent.click(screen.getByRole('button', { name: '今日' }))
    expect(heading()).toBe('2026年11月29日〜12月5日')
    expect(screen.getByRole('button', { name: '週' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('月表示で「今日」を押すと今日の月に戻る', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await fireEvent.click(screen.getByRole('button', { name: '今日' }))
    expect(heading()).toBe('2026年12月')
  })
})

describe('予定の取得', () => {
  it('表示中の期間（格子・週・日の初日〜最終日）を指定して取得する', async () => {
    renderApp()
    await screen.findByRole('table')
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await fireEvent.click(screen.getByRole('button', { name: '日' }))
    await screen.findByTestId('time-scroller')
    expect(eventUrls()).toEqual([
      '2026-11-29~2027-01-02',
      '2026-11-29~2026-12-05',
      '2026-12-05~2026-12-05',
    ])
  })

  it('取得中は「読み込み中」と表示し、届いたら予定を描く', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const ok = okApi()
    handler = async (url) => {
      await gate
      return ok(url)
    }
    renderApp()
    expect(screen.getByRole('status').textContent).toBe('読み込み中')
    release()
    await screen.findByRole('table')
    expect(screen.queryByText('読み込み中')).toBeNull()
  })

  it('取得に失敗したら「予定を読み込めませんでした」と「再読み込み」を出し、再読み込みで表示する', async () => {
    handler = () => json({ error: { code: 'internal' } }, 500)
    renderApp()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('予定を読み込めませんでした')
    handler = okApi()
    await fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))
    await screen.findByRole('table')
    expect(screen.getByText('会議')).toBeTruthy()
  })

  it('通信できない場合も失敗として表示する', async () => {
    handler = () => Promise.reject(new TypeError('Failed to fetch'))
    renderApp()
    expect((await screen.findByRole('alert')).textContent).toContain('予定を読み込めませんでした')
  })

  it('200でも本文がJSONとして壊れていれば失敗として表示する', async () => {
    handler = () => new Response('{broken', { status: 200 })
    renderApp()
    expect((await screen.findByRole('alert')).textContent).toContain('予定を読み込めませんでした')
  })

  it('期間が変わらない操作（表示中の月の中で「今日」）では取り直さない', async () => {
    renderApp()
    await screen.findByRole('table')
    const before = fetchMock.mock.calls.length
    await fireEvent.click(screen.getByRole('button', { name: '今日' }))
    expect(fetchMock.mock.calls.length).toBe(before)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('移動で古い要求が中断されても、失敗の表示を出さない', async () => {
    const ok = okApi()
    // 最初の期間の予定の要求は、中断されるまで返さない（中断されると fetchMock が AbortError で失敗させる）
    handler = (url) =>
      url.pathname === '/api/events' && url.searchParams.get('from') === '2026-11-29'
        ? new Promise<Response>(() => {})
        : ok(url)
    renderApp()
    const first = lastSignal()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    expect(first.aborted).toBe(true)
    await screen.findByRole('table')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('カテゴリの取得だけ失敗しても失敗として表示する', async () => {
    const ok = okApi()
    handler = (url) => (url.pathname === '/api/categories' ? json({}, 500) : ok(url))
    renderApp()
    expect((await screen.findByRole('alert')).textContent).toContain('予定を読み込めませんでした')
  })

  it('期間を続けて移動したとき、古い期間の応答が後から届いても最新の期間の予定を表示する', async () => {
    const pending: { from: string; resolve: () => void }[] = []
    const janEvent = makeEvent(10, '新年会', t('2027-01-08', '19:00'), t('2027-01-08', '21:00'))
    const febEvent = makeEvent(11, '節分', t('2027-02-03', '19:00'), t('2027-02-03', '20:00'))
    const ok = okApi([janEvent, febEvent])
    handler = (url) =>
      url.pathname === '/api/categories'
        ? ok(url)
        : new Promise<Response>((resolve) =>
            pending.push({ from: url.searchParams.get('from')!, resolve: () => resolve(ok(url)) }),
          )
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' })) // 2027年1月
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' })) // 2027年2月
    expect(pending.map((p) => p.from)).toEqual(['2026-11-29', '2026-12-27', '2027-01-31'])
    pending[2]!.resolve()
    await screen.findByText('節分')
    pending[1]!.resolve()
    pending[0]!.resolve()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText('新年会')).toBeNull()
    expect(screen.getByText('節分')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('月表示の予定', () => {
  it('各日に帯・時刻付き予定を描き、カテゴリの色を付ける', async () => {
    const { container } = renderApp()
    await screen.findByRole('table')
    const dec1 = container.querySelector('[data-date="2026-12-1"]') as HTMLElement
    const dec2 = container.querySelector('[data-date="2026-12-2"]') as HTMLElement
    expect(within(dec1).getByText('出張').closest('li')?.getAttribute('style')).toContain(
      'background: rgb(21, 101, 192)',
    )
    expect(within(dec2).getByText('（続き）出張')).toBeTruthy()
    const dec3 = container.querySelector('[data-date="2026-12-3"]') as HTMLElement
    expect(dec3.querySelector('li')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('10:00 会議')
  })

  it('カテゴリ未設定と、一覧にないカテゴリの予定は灰色で描く', async () => {
    handler = okApi([
      makeEvent(30, '未設定', '2026-12-08', '2026-12-08', null),
      makeEvent(31, '不明', '2026-12-09', '2026-12-09', 999),
    ])
    renderApp()
    await screen.findByRole('table')
    for (const title of ['未設定', '不明']) {
      expect(screen.getByText(title).closest('li')?.getAttribute('style')).toContain(
        'background: rgb(97, 97, 97)',
      )
    }
  })

  it('4件以上ある日は3件と「他N件」を表示し、「他N件」でその日の日表示へ移る', async () => {
    const { container } = renderApp()
    await screen.findByRole('table')
    const dec5 = container.querySelector('[data-date="2026-12-5"]') as HTMLElement
    const titles = [...dec5.querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim())
    expect(titles).toEqual(['（続き）夜勤', '9:00 朝会', '12:00 昼食'])
    await fireEvent.click(within(dec5).getByRole('button', { name: '他1件' }))
    expect(heading()).toBe('2026年12月5日（土）')
    expect(screen.getByRole('button', { name: '日' }).getAttribute('aria-pressed')).toBe('true')
    await screen.findByText('買い物')
  })

  it('日付の数字を選ぶとその日の日表示へ移る', async () => {
    renderApp()
    await screen.findByRole('table')
    await fireEvent.click(screen.getByRole('button', { name: '12月3日の日表示' }))
    expect(heading()).toBe('2026年12月3日（木）')
  })
})

describe('週表示・日表示の予定', () => {
  async function openWeek() {
    const r = renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await screen.findByTestId('time-scroller')
    return r
  }

  it('終日予定は終日欄に、時刻付き予定は時間帯の位置に描く', async () => {
    const { container } = await openWeek()
    const bar = screen.getByText('出張')
    expect(bar.classList).toContain('bar')
    // 12/1（火）は列番号3（1始まり）から2列
    expect(bar.getAttribute('style')).toContain('grid-column: 3 / span 2')
    const meeting = screen.getByText('会議').closest('.block') as HTMLElement
    expect(meeting.closest('[data-date]')?.getAttribute('data-date')).toBe('2026-12-3')
    expect(meeting.style.top).toBe('480px') // 10:00 × 48px
    expect(meeting.style.height).toBe('48px')
    expect(meeting.textContent).toContain('10:00〜11:00')
    expect(container.querySelectorAll('.bar')).toHaveLength(1)
  })

  it('日をまたぐ時刻付き予定は日ごとに分けて描く', async () => {
    const { container } = await openWeek()
    const blocks = [...container.querySelectorAll('.block')].filter((b) => b.textContent?.includes('夜勤'))
    expect(blocks.map((b) => b.closest('[data-date]')?.getAttribute('data-date'))).toEqual([
      '2026-12-4',
      '2026-12-5',
    ])
    expect((blocks[0] as HTMLElement).style.top).toBe('1056px') // 22:00
    expect((blocks[1] as HTMLElement).style.top).toBe('0px')
    expect((blocks[1] as HTMLElement).style.height).toBe('96px') // 0:00〜2:00
  })

  it('今日の列だけに現在時刻の線を描く', async () => {
    await openWeek()
    const lines = screen.getAllByTestId('now-line')
    expect(lines).toHaveLength(1)
    expect(lines[0]!.closest('[data-date]')?.getAttribute('data-date')).toBe('2026-12-5')
    expect(lines[0]!.style.top).toBe('480px') // 10:00
  })

  it('表示したとき（期間の移動後も）8:00の位置（384px）へスクロールする', async () => {
    // jsdomはレイアウトを持たないため、代入された値を記録して確かめる
    const assigned: number[] = []
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get: desc.get,
      set(v: number) {
        assigned.push(v)
      },
    })
    try {
      await openWeek()
      expect(assigned).toEqual([384])
      await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
      await screen.findByText('2026年12月6日〜12月12日')
      await screen.findByTestId('time-scroller')
      expect(assigned).toEqual([384, 384])
    } finally {
      Object.defineProperty(Element.prototype, 'scrollTop', desc)
    }
  })

  it('同じIDの繰り返しの各回が同じ日に並んでも、両方を描く', async () => {
    const repeat = (start: string, end: string) => ({
      ...makeEvent(20, '定例', t('2026-12-02', start), t('2026-12-02', end)),
      originalStart: t('2026-12-02', start),
    })
    handler = okApi([repeat('09:00', '10:00'), repeat('15:00', '16:00')])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { container } = await openWeek()
    const blocks = [...container.querySelectorAll('.block')].map((b) => b.textContent)
    expect(blocks).toHaveLength(2)
    expect(warn.mock.calls.flat().join(' ')).not.toContain('Duplicate keys')
    warn.mockRestore()
  })

  it('週表示の列の見出しの日付でその日の日表示へ移る', async () => {
    await openWeek()
    await fireEvent.click(screen.getByRole('button', { name: '12月1日の日表示' }))
    expect(heading()).toBe('2026年12月1日（火）')
    await screen.findByTestId('time-scroller')
    expect(screen.queryByRole('button', { name: '12月1日の日表示' })).toBeNull()
  })
})

describe('現在時刻の線の更新', () => {
  it('1分ごとに位置を更新し、日付が変われば線を出す列も変わる', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let current = new Date('2026-12-05T14:58:00Z') // 日本時間 23:58
    const { container } = render(App, { props: { now: () => current } })
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await waitFor(() => expect(screen.getByTestId('now-line')).toBeTruthy())
    expect(screen.getByTestId('now-line').style.top).toBe(`${(1438 / 60) * 48}px`)

    current = new Date('2026-12-05T14:59:00Z') // 23:59
    await vi.advanceTimersByTimeAsync(60_000)
    expect(screen.getByTestId('now-line').style.top).toBe(`${(1439 / 60) * 48}px`)

    current = new Date('2026-12-05T15:00:00Z') // 翌日 0:00（週の外）
    await vi.advanceTimersByTimeAsync(60_000)
    expect(container.querySelectorAll('[data-testid="now-line"]')).toHaveLength(0)

    // 月表示に戻すと時間軸のタイマーを止める（残るのは定期更新のタイマーだけ）
    await fireEvent.click(screen.getByRole('button', { name: '月' }))
    await screen.findByRole('table')
    expect(vi.getTimerCount()).toBe(1)
  })
})

describe('画面の定期更新（F-16）', () => {
  let visibility: DocumentVisibilityState
  const setVisibility = (v: DocumentVisibilityState) => {
    visibility = v
    document.dispatchEvent(new Event('visibilitychange'))
  }
  const eventCalls = () => eventUrls().length
  const warning = () => screen.queryByText(/最新の予定を取得できませんでした/)
  /** 応答の処理を流し切る（setInterval を偽物にしていると waitFor の定期確認が動かないため） */
  const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
  }

  beforeEach(() => {
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('30秒ごとに表示中の期間を再取得し、追加・変更・削除を反映する', async () => {
    renderApp()
    await screen.findByText('会議')
    expect(eventCalls()).toBe(1)

    handler = okApi([
      makeEvent(2, '会議（変更）', t('2026-12-03', '10:00'), t('2026-12-03', '11:00'), 1),
      makeEvent(7, '新しい予定', t('2026-12-10', '10:00'), t('2026-12-10', '11:00')),
    ])
    await vi.advanceTimersByTimeAsync(29_999)
    expect(eventCalls()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await screen.findByText('新しい予定')
    expect(eventUrls()[1]).toBe(eventUrls()[0])
    expect(screen.getByText('会議（変更）')).toBeTruthy()
    expect(screen.queryByText('出張')).toBeNull()
    expect(screen.queryByText('読み込み中')).toBeNull()
  })

  it('再取得中は「読み込み中」を出さず、表示を変えない', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => new Promise<Response>(() => {})
    await vi.advanceTimersByTimeAsync(30_000)
    expect(eventCalls()).toBe(2)
    expect(screen.queryByText('読み込み中')).toBeNull()
    expect(screen.getByText('会議')).toBeTruthy()
  })

  it('タブが非表示の間は再取得せず、再び表示されたときに直ちに再取得する', async () => {
    renderApp()
    await screen.findByText('会議')
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(90_000)
    expect(eventCalls()).toBe(1)
    handler = okApi([])
    setVisibility('visible')
    await waitFor(() => expect(screen.queryByText('会議')).toBeNull())
    expect(eventCalls()).toBe(2)
  })

  it('再取得に失敗したら予定を残したまま警告と「再試行」を出し、再試行の成功で消す', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => json({ error: 'x' }, 500)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())
    expect(screen.getByText('会議')).toBeTruthy()
    expect(screen.queryByText('予定を読み込めませんでした')).toBeNull()

    // 再試行の途中も警告は消さず、再試行も失敗すれば警告は残る
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    handler = async () => {
      await gate
      return json({ error: 'x' }, 500)
    }
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await waitFor(() => expect(eventCalls()).toBe(3))
    expect(warning()).toBeTruthy()
    release()
    await flush()
    // 再試行が終わっていれば次の再試行を出せる（進行中は重ねて出さない）
    handler = () => new Promise<Response>(() => {})
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    expect(eventCalls()).toBe(4)
    expect(warning()).toBeTruthy()
  })

  it('再取得の進行中に「再試行」を押すと、進行中の要求を中断して直ちに取り直す', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => json({ error: 'x' }, 500)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())

    // 1回目の再試行は応答が返らないまま進行中になる
    handler = () => new Promise<Response>(() => {})
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    expect(eventCalls()).toBe(3)
    const first = lastSignal()

    // 進行中にもう一度押すと、前の要求を中断して新しい要求を出す
    handler = okApi([makeEvent(8, '再試行の結果', t('2026-12-10', '10:00'), t('2026-12-10', '11:00'))])
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    expect(eventCalls()).toBe(4)
    expect(first.aborted).toBe(true)
    await flush()
    expect(screen.getByText('再試行の結果')).toBeTruthy()
    // 中断された要求は失敗として扱わない
    expect(warning()).toBeNull()
  })

  it('「再試行」で割り込んだ後も、定期更新は進行中の再取得に重ねない', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => json({ error: 'x' }, 500)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())

    handler = () => new Promise<Response>(() => {})
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await flush() // 中断された1回目の要求の後始末を終わらせる
    expect(eventCalls()).toBe(4)
    // 2回目の再試行は進行中のため、定期更新・タブ再表示は要求を出さない
    await vi.advanceTimersByTimeAsync(30_000)
    setVisibility('visible')
    await flush()
    expect(eventCalls()).toBe(4)
  })

  it('「再試行」が成功したら警告を消す', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => json({ error: 'x' }, 500)
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())
    handler = okApi()
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await waitFor(() => expect(warning()).toBeNull())
    expect(screen.getByText('会議')).toBeTruthy()
  })

  it('次の定期更新が成功しても警告を消す', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => Promise.reject(new TypeError('network'))
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())
    handler = okApi()
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeNull())
  })

  it('再取得の途中で期間を移動しても警告を出さず、移動先を表示する', async () => {
    renderApp()
    await screen.findByText('会議')
    const ok = okApi()
    handler = (url) =>
      url.searchParams.get('from') === '2026-11-29'
        ? new Promise<Response>(() => {})
        : ok(url)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(eventCalls()).toBe(2)
    const refreshSignal = lastSignal()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    expect(refreshSignal.aborted).toBe(true) // 再取得は AbortError で失敗する
    expect(heading()).toBe('2027年1月')
    await waitFor(() => expect(screen.queryByText('読み込み中')).toBeNull())
    await flush()
    expect(screen.getByRole('table')).toBeTruthy()
    expect(warning()).toBeNull()

    // 中断された再取得の後も、定期更新は続く
    await vi.advanceTimersByTimeAsync(30_000)
    expect(eventCalls()).toBe(4)
    expect(eventUrls()[3]).toBe(eventUrls()[2])
    expect(warning()).toBeNull()
  })

  it('期間の移動中（読み込み中）は再取得しない。移動先の取得に失敗しても警告ではなく通常の失敗表示を出す', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => new Promise<Response>(() => {})
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    expect(screen.getByText('読み込み中')).toBeTruthy()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(eventCalls()).toBe(2)
    cleanup()

    handler = okApi()
    renderApp()
    await screen.findByText('会議')
    handler = () => json({ error: 'x' }, 500)
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await screen.findByText('予定を読み込めませんでした')
    expect(warning()).toBeNull()
  })

  it('再取得の進行中は新しい再取得を重ねて出さない', async () => {
    renderApp()
    await screen.findByText('会議')
    handler = () => new Promise<Response>(() => {})
    await vi.advanceTimersByTimeAsync(30_000)
    setVisibility('hidden')
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(eventCalls()).toBe(2)
  })

  it('再取得しても週表示のスクロール位置を戻さない', async () => {
    renderApp()
    await screen.findByText('会議')
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await screen.findByText('会議')
    const scroller = screen.getByTestId('time-scroller')
    scroller.scrollTop = 100
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(eventCalls()).toBe(3))
    expect(scroller.scrollTop).toBe(100)
  })

  it('画面を閉じたらタイマーとタブの監視を止め、進行中の再取得を中断する', async () => {
    const { unmount } = renderApp()
    await screen.findByText('会議')
    handler = () => new Promise<Response>(() => {})
    await vi.advanceTimersByTimeAsync(30_000)
    const refreshSignal = lastSignal()
    unmount()
    expect(refreshSignal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(eventCalls()).toBe(2)
  })
})

describe('予定詳細（MDL-01）', () => {
  const dialog = () => screen.getByRole('dialog')
  const field = (id: string) => within(dialog()).queryByTestId(id)?.textContent?.replace(/\s+/g, ' ').trim()

  /** 予定詳細の確認に使うAPI。一覧は okApi と同じで、予定の取得とゴミ箱も返す */
  function detailApi(
    list: CalendarEvent[],
    opts: { get?: (id: number) => Response | Promise<Response>; trash?: CalendarEvent[] } = {},
  ): Handler {
    const base = okApi(list)
    return (url) => {
      const m = url.pathname.match(/^\/api\/events\/(\d+)$/)
      if (m) return opts.get ? opts.get(Number(m[1])) : json({ error: { code: 'not_found' } }, 404)
      if (url.pathname === '/api/trash') return json(opts.trash ?? [])
      return base(url)
    }
  }

  it('月表示で時刻付き予定を選ぶと詳細が開き、タイトル・日時・カテゴリを表示する', async () => {
    renderApp()
    await screen.findByRole('table')
    await fireEvent.click(screen.getByRole('button', { name: '会議、2026年12月3日（木） 10:00〜11:00の詳細' }))
    expect(within(dialog()).getByRole('heading', { name: '会議' })).toBeTruthy()
    expect(field('detail-when')).toBe('2026年12月3日（木） 10:00〜11:00')
    expect(field('detail-category')).toBe('仕事')
    expect(within(dialog()).queryByTestId('detail-repeat')).toBeNull()
    expect(within(dialog()).queryByTestId('detail-description')).toBeNull()
    // 「×」へフォーカスを移し、「編集」「削除」は押せる状態で表示する
    expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: '閉じる' }))
    expect((within(dialog()).getByRole('button', { name: '編集' }) as HTMLButtonElement).disabled).toBe(false)
    expect((within(dialog()).getByRole('button', { name: '削除' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('月表示の帯（続きを含む）を選ぶと、終日・複数日の詳細が開く', async () => {
    renderApp()
    await screen.findByRole('table')
    await fireEvent.click(screen.getByText('（続き）出張'))
    expect(field('detail-when')).toBe('2026年12月1日（火）〜12月2日（水） 終日')
  })

  it('週表示の終日欄・時間枠と、日をまたぐ予定のどちらの枠からも同じ詳細を開く（A-04）', async () => {
    const { container } = renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await screen.findByTestId('time-scroller')
    await fireEvent.click(screen.getByText('出張'))
    expect(field('detail-when')).toBe('2026年12月1日（火）〜12月2日（水） 終日')
    await fireEvent.click(within(dialog()).getByRole('button', { name: '閉じる' }))

    const blocks = [...container.querySelectorAll('.block')].filter((b) => b.textContent?.includes('夜勤'))
    expect(blocks).toHaveLength(2)
    for (const b of blocks) {
      await fireEvent.click(b)
      expect(field('detail-when')).toBe('2026年12月4日（金） 22:00〜12月5日（土） 2:00')
      await fireEvent.click(within(dialog()).getByRole('button', { name: '閉じる' }))
    }
  })

  it('繰り返し・カテゴリ未設定・一覧にないカテゴリ・改行のある説明を表示する', async () => {
    handler = okApi([
      {
        ...makeEvent(40, '定例', t('2026-12-07', '09:00'), t('2026-12-07', '09:30')),
        originalStart: t('2026-12-07', '09:00'),
        description: '1行目\n2行目',
        repeat: { type: 'weekly', weekdays: ['MO', 'WE'], endType: 'count', until: null, count: 10 },
        modified: true,
      },
      makeEvent(41, '不明', '2026-12-09', '2026-12-09', 999),
    ])
    renderApp()
    await screen.findByRole('table')
    await fireEvent.click(screen.getByText('定例'))
    expect(field('detail-repeat')).toBe('毎週 月曜日・水曜日（10回）（この回のみ変更済み）')
    expect(field('detail-category')).toBe('カテゴリ未設定')
    expect(within(dialog()).getByTestId('detail-description').textContent).toBe('1行目\n2行目')
    await fireEvent.click(within(dialog()).getByRole('button', { name: '閉じる' }))
    await fireEvent.click(screen.getByText('不明'))
    expect(field('detail-category')).toBe('カテゴリ未設定')
  })

  it('「×」・Esc・外側で閉じ、内側を選んでも閉じない。閉じたら選んだ予定へフォーカスを戻す', async () => {
    renderApp()
    await screen.findByRole('table')
    const button = screen.getByText('会議').closest('button') as HTMLButtonElement
    const open = async () => {
      button.focus()
      await fireEvent.click(button)
      expect(screen.queryByRole('dialog')).not.toBeNull()
    }

    await open()
    await fireEvent.click(within(dialog()).getByRole('button', { name: '閉じる' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(button))

    await open()
    await fireEvent.click(dialog())
    await fireEvent.click(within(dialog()).getByTestId('detail-when'))
    expect(screen.queryByRole('dialog')).not.toBeNull()
    // 日本語入力の確定中の Esc では閉じない
    await fireEvent.keyDown(document, { key: 'Escape', isComposing: true })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    // ダイアログ内で押し始めて外側で離した場合（文字の選択など）は閉じない
    await open()
    const overlay = screen.getByTestId('modal-overlay')
    await fireEvent.mouseDown(within(dialog()).getByTestId('detail-when'))
    await fireEvent.click(overlay)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    await fireEvent.mouseDown(overlay)
    await fireEvent.click(overlay)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('開いている間は背面のカレンダーを操作できない（inert）', async () => {
    const { container } = renderApp()
    await screen.findByRole('table')
    const calendar = container.querySelector('.calendar') as HTMLElement
    expect(calendar.hasAttribute('inert')).toBe(false)
    await fireEvent.click(screen.getByText('会議'))
    expect(calendar.hasAttribute('inert')).toBe(true)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(calendar.hasAttribute('inert')).toBe(false)
  })

  describe('開いている間の定期更新', () => {
    const flush = async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
    }
    beforeEach(() => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })

    async function openMeeting(list: CalendarEvent[] = sampleEvents) {
      handler = detailApi(list)
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByText('会議'))
    }
    const deletedMessage = () => within(dialog()).queryByText('この予定は削除されました')

    it('予定が更新されたら詳細の表示も新しい内容にする', async () => {
      await openMeeting()
      handler = detailApi([
        { ...makeEvent(2, '会議（変更）', t('2026-12-03', '13:00'), t('2026-12-03', '14:00'), 1), description: '議題' },
      ])
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(within(dialog()).getByRole('heading', { name: '会議（変更）' })).toBeTruthy()
      expect(field('detail-when')).toBe('2026年12月3日（木） 13:00〜14:00')
      expect(field('detail-description')).toBe('議題')
      expect(deletedMessage()).toBeNull()
    })

    it('一覧から消え、予定の取得が404なら「この予定は削除されました」を出し、編集・削除を押せなくする', async () => {
      await openMeeting()
      handler = detailApi([])
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()?.getAttribute('role')).toBe('status')
      expect((within(dialog()).getByRole('button', { name: '編集' }) as HTMLButtonElement).disabled).toBe(true)
      expect((within(dialog()).getByRole('button', { name: '削除' }) as HTMLButtonElement).disabled).toBe(true)
      expect(within(dialog()).getByRole('heading', { name: '会議' })).toBeTruthy()
    })

    it('一覧から消えても予定を取得できれば（期間の外へ移動）、削除とせず内容を更新する', async () => {
      await openMeeting()
      handler = detailApi([], {
        get: () => json(makeEvent(2, '会議', t('2027-02-03', '10:00'), t('2027-02-03', '11:00'), 1)),
      })
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
      expect(field('detail-when')).toBe('2027年2月3日（水） 10:00〜11:00')

      // 次の更新でも一覧に無いが、取得できる間は削除としない。後から削除されれば削除と表示する
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
      expect(field('detail-when')).toBe('2027年2月3日（水） 10:00〜11:00')
      handler = detailApi([])
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).not.toBeNull()
    })

    it('繰り返しの回が一覧から消え、その回がゴミ箱にあれば削除と表示する。無ければ前の表示を保つ', async () => {
      const occ: CalendarEvent = {
        ...makeEvent(50, '朝会', t('2026-12-08', '09:00'), t('2026-12-08', '09:30')),
        originalStart: t('2026-12-08', '09:00'),
        repeat: { type: 'daily', weekdays: null, endType: 'none', until: null, count: null },
      }
      const parent = { ...occ, start: t('2026-12-01', '09:00'), end: t('2026-12-01', '09:30'), originalStart: null }
      handler = detailApi([occ])
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByText('朝会'))

      // ゴミ箱に無い（別の回だけがある）：前の表示を保つ
      handler = detailApi([], { get: () => json(parent), trash: [{ ...occ, originalStart: t('2026-12-09', '09:00') }] })
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
      expect(field('detail-when')).toBe('2026年12月8日（火） 9:00〜9:30')

      // ゴミ箱にその回がある：削除
      handler = detailApi([], { get: () => json(parent), trash: [occ] })
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).not.toBeNull()
    })

    it('再取得に失敗した場合や、確認の取得が404以外で失敗した場合は削除と表示しない', async () => {
      await openMeeting()
      handler = () => json({ error: 'x' }, 500)
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()

      handler = detailApi([], { get: () => json({ error: 'x' }, 500) })
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
    })

    it('確認の取得中に閉じて別の予定を開いた場合、古い結果で削除と表示しない', async () => {
      await openMeeting()
      let respond404: () => void = () => {}
      handler = detailApi(sampleEvents.filter((e) => e.id !== 2), {
        get: () =>
          new Promise<Response>((resolve) => {
            respond404 = () => resolve(json({ error: { code: 'not_found' } }, 404))
          }),
      })
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      await fireEvent.keyDown(document, { key: 'Escape' })
      await fireEvent.click(screen.getByText('朝会'))
      respond404()
      await flush()
      expect(within(dialog()).getByRole('heading', { name: '朝会' })).toBeTruthy()
      expect(deletedMessage()).toBeNull()
    })
  })
})

describe('予定の追加（MDL-02）', () => {
  type Post = { body: Record<string, unknown> }
  let posts: Post[]
  let stored: CalendarEvent[]
  /** POST の応答。既定は保存して 201 */
  let onPost: (body: Record<string, unknown>) => Promise<Response> | Response

  function addApi(): Handler {
    const read = okApi()
    return (url, init) => {
      if (url.pathname === '/api/events' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        posts.push({ body })
        return onPost(body)
      }
      if (url.pathname === '/api/events') {
        const from = url.searchParams.get('from')!
        const to = url.searchParams.get('to')!
        return json(stored.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from))
      }
      return read(url, init)
    }
  }

  beforeEach(() => {
    posts = []
    stored = [...sampleEvents]
    onPost = (body) => {
      const ev = { ...(body as unknown as CalendarEvent), id: 100, originalStart: null, modified: false }
      stored.push(ev)
      return json(ev, 201)
    }
    handler = addApi()
  })

  const dialog = () => screen.getByRole('dialog', { name: '予定を追加' })
  const q = () => within(dialog())
  async function openAdd() {
    renderApp()
    await screen.findByRole('table')
    // jsdom はクリックでフォーカスを移さないため、押す前にボタンへ置く
    const button = screen.getByRole('button', { name: '＋予定を追加' })
    button.focus()
    await fireEvent.click(button)
    return dialog()
  }
  const value = (label: string) => (q().getByLabelText(label) as HTMLInputElement).value

  it('「＋予定を追加」で、今日の次の正時から1時間を初期値に開き、タイトルに入力位置を置く', async () => {
    await openAdd()
    expect(value('開始日')).toBe('2026-12-05')
    expect(value('開始時刻')).toBe('11:00')
    expect(value('終了日')).toBe('2026-12-05')
    expect(value('終了時刻')).toBe('12:00')
    expect((q().getByLabelText('繰り返し') as HTMLSelectElement).value).toBe('none')
    expect((q().getByLabelText('カテゴリ') as HTMLSelectElement).value).toBe('')
    expect(document.activeElement).toBe(q().getByLabelText(/タイトル/))
    expect(document.querySelector('.calendar')!.hasAttribute('inert')).toBe(true)
  })

  it('表示中の月に今日を含まない場合は、その月の1日', async () => {
    renderApp()
    await screen.findByRole('table')
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await screen.findByRole('table')
    await fireEvent.click(screen.getByRole('button', { name: '＋予定を追加' }))
    expect(value('開始日')).toBe('2027-01-01')
  })

  it('入力して保存すると、本文を送って閉じ、再取得した予定を表示する（カテゴリ未設定・説明なし）', async () => {
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '歯医者')
    const before = eventUrls().length
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(posts).toHaveLength(1)
    expect(posts[0]!.body).toEqual({
      title: '歯医者',
      description: null,
      allDay: false,
      start: '2026-12-05T11:00:00+09:00',
      end: '2026-12-05T12:00:00+09:00',
      categoryId: null,
      repeat: null,
    })
    await screen.findByRole('button', { name: /歯医者/ })
    // 保存の後に表示中の期間を1回取り直す（eventUrls は POST も数える）
    expect(eventUrls().length).toBe(before + 2)
    expect(document.querySelector('.calendar')!.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '＋予定を追加' }))
  })

  it('開始時刻を変えると、長さを保って終了も動く', async () => {
    await openAdd()
    await fireEvent.change(q().getByLabelText('開始時刻'), { target: { value: '23:30' } })
    expect(value('終了日')).toBe('2026-12-06')
    expect(value('終了時刻')).toBe('00:30')
  })

  it('終日をオンにすると時刻欄を隠し、日付だけを送る', async () => {
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '旅行')
    await fireEvent.click(q().getByLabelText('終日'))
    expect(q().queryByLabelText('開始時刻')).toBeNull()
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toMatchObject({ allDay: true, start: '2026-12-05', end: '2026-12-05' })
  })

  it('毎週は開始日の曜日を選んだ状態で外せず、開始日を変えると新しい曜日も選ぶ。終了条件・カテゴリ・説明も送る', async () => {
    await openAdd()
    expect(q().queryByLabelText('土')).toBeNull()
    await fireEvent.update(q().getByLabelText('繰り返し'), 'weekly')
    const sat = q().getByLabelText('土') as HTMLInputElement
    expect(sat.checked).toBe(true)
    expect(sat.disabled).toBe(true)
    await fireEvent.change(q().getByLabelText('開始日'), { target: { value: '2026-12-07' } })
    expect((q().getByLabelText('月') as HTMLInputElement).checked).toBe(true)
    expect((q().getByLabelText('月') as HTMLInputElement).disabled).toBe(true)
    await fireEvent.click(q().getByLabelText('回数'))
    await fireEvent.update(q().getByLabelText('繰り返しの回数'), '10')
    await fireEvent.update(q().getByLabelText('カテゴリ'), '1')
    await fireEvent.update(q().getByLabelText('説明'), '定期検診\n午前')
    await fireEvent.update(q().getByLabelText(/タイトル/), '定例')
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({
      title: '定例',
      description: '定期検診\n午前',
      allDay: false,
      start: '2026-12-07T11:00:00+09:00',
      end: '2026-12-07T12:00:00+09:00',
      categoryId: 1,
      repeat: { type: 'weekly', weekdays: ['MO', 'SA'], endType: 'count', until: null, count: 10 },
    })
  })

  it('入力に問題があれば欄の下に理由を出し、最初の欄へ入力位置を移して送らない', async () => {
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '　 ')
    await fireEvent.update(q().getByLabelText('終了時刻'), '10:00')
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    expect(q().getByText('タイトルを入力してください。')).toBeTruthy()
    expect(q().getByText('終了日時は開始日時より後にしてください。')).toBeTruthy()
    expect(document.activeElement).toBe(q().getByLabelText(/タイトル/))
    expect(posts).toHaveLength(0)
  })

  describe('誤りの文言を欄と結び付ける', () => {
    /** aria-describedby が指す要素の文言（無ければ null） */
    function described(el: HTMLElement): string | null {
      const id = el.getAttribute('aria-describedby')
      if (!id) return null
      return document.getElementById(id)?.textContent?.trim() ?? null
    }
    const el = (label: string) => q().getByLabelText(label)
    async function save() {
      await fireEvent.click(q().getByRole('button', { name: '保存' }))
    }
    async function openWithTitle() {
      await openAdd()
      await fireEvent.update(q().getByLabelText(/タイトル/), '会議')
    }
    function serverError(fields: Record<string, string>) {
      onPost = () => json({ error: { code: 'validation_error', message: '入力内容を確認してください。', fields } }, 400)
    }

    it('タイトルの誤りを入力欄に結び付ける', async () => {
      await openAdd()
      await save()
      const title = q().getByLabelText(/タイトル/)
      expect(title.getAttribute('aria-invalid')).toBe('true')
      expect(described(title)).toBe('タイトルを入力してください。')
    })

    it.each([
      ['開始', '開始日', '開始時刻', '開始日時を正しく入力してください。'],
      ['終了', '終了日', '終了時刻', '終了日時を正しく入力してください。'],
    ])('%sの時刻だけが誤りなら時刻欄に付け、時刻欄へ入力位置を移す', async (_, dateLabel, timeLabel, message) => {
      await openWithTitle()
      // 開始時刻は change、終了時刻は v-model（input）で受け取るため両方を起こす
      await fireEvent.update(el(timeLabel), '')
      await fireEvent.change(el(timeLabel), { target: { value: '' } })
      await save()
      expect(el(timeLabel).getAttribute('aria-invalid')).toBe('true')
      expect(el(dateLabel).getAttribute('aria-invalid')).toBe('false')
      expect(described(el(timeLabel))).toBe(message)
      expect(described(el(dateLabel))).toBe(message)
      expect(document.activeElement).toBe(el(timeLabel))
      expect(posts).toHaveLength(0)
    })

    it('開始日が誤りなら日付欄に付け、日付欄へ入力位置を移す', async () => {
      await openWithTitle()
      await fireEvent.change(el('開始日'), { target: { value: '' } })
      await save()
      expect(el('開始日').getAttribute('aria-invalid')).toBe('true')
      expect(el('開始時刻').getAttribute('aria-invalid')).toBe('false')
      expect(document.activeElement).toBe(el('開始日'))
    })

    it.each([
      ['終了が開始より前', '2026-12-05', '10:00', '終了日時は開始日時より後にしてください。'],
      ['期間が366日を超える', '2027-12-06', '12:00', '予定の期間は366日以内にしてください。'],
    ])('%sなら終了日・終了時刻の両方に付け、日付欄へ入力位置を移す', async (_, date, time, message) => {
      await openWithTitle()
      await fireEvent.update(el('終了日'), date)
      await fireEvent.update(el('終了時刻'), time)
      await save()
      expect(el('終了日').getAttribute('aria-invalid')).toBe('true')
      expect(el('終了時刻').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('終了日'))).toBe(message)
      expect(described(el('終了時刻'))).toBe(message)
      expect(document.activeElement).toBe(el('終了日'))
    })

    it('誤りの表示中に終日へ切り替えても、日付欄の結び付けは切れない', async () => {
      await openWithTitle()
      await fireEvent.change(el('開始時刻'), { target: { value: '' } })
      await save()
      await fireEvent.click(el('終日'))
      expect(q().queryByLabelText('開始時刻')).toBeNull()
      expect(el('開始日').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('開始日'))).toBe('開始日時を正しく入力してください。')
    })

    it('誤りの表示中に時刻を直しても、次の保存まで付ける欄は変わらない', async () => {
      await openWithTitle()
      await fireEvent.change(el('開始時刻'), { target: { value: '' } })
      await save()
      await fireEvent.change(el('開始時刻'), { target: { value: '09:00' } })
      expect(el('開始時刻').getAttribute('aria-invalid')).toBe('true')
      expect(el('開始日').getAttribute('aria-invalid')).toBe('false')
    })

    it('終日で開始日が誤りなら開始日へ入力位置を移す', async () => {
      await openWithTitle()
      await fireEvent.click(el('終日'))
      await fireEvent.change(el('開始日'), { target: { value: '' } })
      await save()
      expect(el('開始日').getAttribute('aria-invalid')).toBe('true')
      expect(document.activeElement).toBe(el('開始日'))
    })

    it('曜日の誤りは各曜日に付け、外せない曜日を除いた最初の曜日へ入力位置を移す（開始日が日曜）', async () => {
      serverError({ 'repeat.weekdays': '曜日には開始日の曜日を含めてください。' })
      await openWithTitle()
      await fireEvent.change(el('開始日'), { target: { value: '2026-12-06' } })
      await fireEvent.update(el('繰り返し'), 'weekly')
      expect((el('日') as HTMLInputElement).disabled).toBe(true)
      await save()
      await q().findByText('曜日には開始日の曜日を含めてください。')
      for (const d of ['日', '月', '土']) {
        expect(el(d).getAttribute('aria-invalid')).toBe('true')
        expect(described(el(d))).toBe('曜日には開始日の曜日を含めてください。')
      }
      expect(document.activeElement).toBe(el('月'))
    })

    it('回数・繰り返しの終了日の誤りはそれぞれの欄に付け、その欄へ入力位置を移す', async () => {
      await openWithTitle()
      await fireEvent.update(el('繰り返し'), 'daily')
      await fireEvent.click(el('回数'))
      await fireEvent.update(el('繰り返しの回数'), '0')
      await save()
      expect(el('繰り返しの回数').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('繰り返しの回数'))).toBe('回数は1〜999回で入力してください。')
      expect(el('繰り返しの終了日').getAttribute('aria-invalid')).toBe('false')
      expect(document.activeElement).toBe(el('繰り返しの回数'))

      await fireEvent.click(q().getByRole('radio', { name: '終了日' }))
      await save()
      expect(el('繰り返しの終了日').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('繰り返しの終了日'))).toBe('繰り返しの終了日を正しく入力してください。')
      expect(el('繰り返しの回数').getAttribute('aria-invalid')).toBe('false')
      expect(document.activeElement).toBe(el('繰り返しの終了日'))
    })

    it('サーバーが返す終了条件の誤りは各ラジオに付ける', async () => {
      serverError({ 'repeat.endType': '終了条件を正しく選んでください。' })
      await openWithTitle()
      await fireEvent.update(el('繰り返し'), 'daily')
      await save()
      await q().findByText('終了条件を正しく選んでください。')
      const radios = q().getAllByRole('radio')
      expect(radios).toHaveLength(3)
      for (const r of radios) {
        expect(r.getAttribute('aria-invalid')).toBe('true')
        expect(described(r)).toBe('終了条件を正しく選んでください。')
      }
      expect(described(el('繰り返しの終了日'))).toBeNull()
      expect(document.activeElement).toBe(radios[0])
    })

    it('サーバーが返す repeat の誤りは繰り返しの選択欄に付け、その欄へ入力位置を移す', async () => {
      serverError({ repeat: '繰り返しの指定が正しくありません。' })
      await openWithTitle()
      await save()
      await q().findByText('繰り返しの指定が正しくありません。')
      expect(el('繰り返し').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('繰り返し'))).toBe('繰り返しの指定が正しくありません。')
      expect(document.activeElement).toBe(el('繰り返し'))
    })

    it('カテゴリ・説明の誤りを欄に結び付け、直して保存すると外す', async () => {
      serverError({
        start: '開始日時を正しく入力してください。',
        categoryId: 'カテゴリが見つかりません。',
        description: '説明は2000文字以内で入力してください。',
      })
      await openWithTitle()
      await save()
      await q().findByText('カテゴリが見つかりません。')
      // サーバーの誤りは形式が正しい入力に返るため、日付・時刻の両方に付く
      expect(el('開始日').getAttribute('aria-invalid')).toBe('true')
      expect(el('開始時刻').getAttribute('aria-invalid')).toBe('true')
      expect(el('カテゴリ').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('カテゴリ'))).toBe('カテゴリが見つかりません。')
      expect(el('説明').getAttribute('aria-invalid')).toBe('true')
      expect(described(el('説明'))).toBe('説明は2000文字以内で入力してください。')
      expect(document.activeElement).toBe(el('開始日'))

      onPost = () => json({ error: { code: 'internal_error', message: 'x' } }, 500)
      await save()
      await q().findByText('保存できませんでした。時間をおいて再度保存してください。')
      for (const label of ['カテゴリ', '説明', '開始日', '開始時刻']) {
        expect(el(label).getAttribute('aria-invalid')).toBe('false')
        expect(el(label).hasAttribute('aria-describedby')).toBe(false)
      }
    })
  })

  it('保存中は「保存中…」で押せず、二重に送らない', async () => {
    let finish!: (r: Response) => void
    onPost = () => new Promise<Response>((r) => (finish = r))
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '会議')
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    const busy = await q().findByRole('button', { name: '保存中…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    await fireEvent.submit(busy.closest('form')!)
    expect(posts).toHaveLength(1)
    finish(json({ ...sampleEvents[1]!, id: 100, title: '会議' }, 201))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it.each([
    ['500', () => json({ error: { code: 'internal_error', message: 'x' } }, 500)],
    ['404', () => json({ error: { code: 'not_found', message: 'x' } }, 404)],
    ['invalid_request', () => json({ error: { code: 'invalid_request', message: 'x' } }, 400)],
    ['通信断', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('保存に失敗（%s）したら上部に表示して入力を残し、同じ「保存」で再試行できる', async (_, fail) => {
    onPost = fail
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '会議')
    await fireEvent.update(q().getByLabelText('説明'), 'メモ')
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await q().findByText('保存できませんでした。時間をおいて再度保存してください。')
    expect(value('タイトル*')).toBe('会議')
    expect(value('説明')).toBe('メモ')
    onPost = (body) => json({ ...(body as unknown as CalendarEvent), id: 100, originalStart: null }, 201)
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(posts).toHaveLength(2)
    expect(posts[1]!.body).toEqual(posts[0]!.body)
  })

  it('サーバーが入力の誤りを返したら該当する欄に表示し、直して保存すると表示が消える', async () => {
    onPost = () =>
      json(
        {
          error: {
            code: 'validation_error',
            message: '入力内容を確認してください。',
            fields: { start: '開始日時を正しく入力してください。', categoryId: 'カテゴリが見つかりません。' },
          },
        },
        400,
      )
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '会議')
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await q().findByText('カテゴリが見つかりません。')
    expect(q().getByText('開始日時を正しく入力してください。')).toBeTruthy()
    expect(q().queryByText('保存できませんでした。時間をおいて再度保存してください。')).toBeNull()
    expect(document.activeElement).toBe(q().getByLabelText('開始日'))

    onPost = () => json({ error: { code: 'internal_error', message: 'x' } }, 500)
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await q().findByText('保存できませんでした。時間をおいて再度保存してください。')
    expect(q().queryByText('カテゴリが見つかりません。')).toBeNull()
  })

  it.each([
    ['×', () => fireEvent.click(q().getByRole('button', { name: '閉じる' }))],
    ['キャンセル', () => fireEvent.click(q().getByRole('button', { name: 'キャンセル' }))],
    ['Esc', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('%s で入力を破棄して閉じ、再び開くと初期値に戻る', async (_, close) => {
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '途中')
    await close()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(posts).toHaveLength(0)
    await fireEvent.click(screen.getByRole('button', { name: '＋予定を追加' }))
    expect(value('タイトル*')).toBe('')
  })

  it('日本語入力中の Esc・外側のクリックでは閉じない', async () => {
    await openAdd()
    await fireEvent.keyDown(document, { key: 'Escape', isComposing: true })
    await fireEvent.click(dialog().parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeNull()
  })

  it('開いている間の定期更新で、カテゴリが一覧から消えても入力内容は変わらない', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '入力中')
    await fireEvent.update(q().getByLabelText('カテゴリ'), '1')
    const base = addApi()
    handler = (url, init) => (url.pathname === '/api/categories' ? json([]) : base(url, init))
    const before = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    await waitFor(() => expect(q().getByText('（削除されたカテゴリ）')).toBeTruthy())
    expect(value('タイトル*')).toBe('入力中')
    expect((q().getByLabelText('カテゴリ') as HTMLSelectElement).value).toBe('1')
  })

  it('期間の読み込み中に保存が成功しても、保存後に取り直して表示する', async () => {
    let releaseOld!: () => void
    const base = addApi()
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '新しい予定')
    // 保存の前に出た取得は、保存前の一覧を遅れて返す
    const oldList = stored.slice()
    handler = (url, init) => {
      if (url.pathname === '/api/events' && init?.method !== 'POST' && !releaseOld) {
        return new Promise<Response>((r) => (releaseOld = () => r(json(oldList))))
      }
      return base(url, init)
    }
    // 背面の期間移動は inert で押せないため、保存前の再取得を定期更新の代わりに直接起こす
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(releaseOld).toBeTruthy())
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    releaseOld()
    await screen.findByRole('button', { name: /新しい予定/ })
  })

  it('保存中は×・キャンセル・Escで閉じず、保存の結果を反映して閉じる', async () => {
    let finish!: (r: Response) => void
    onPost = (body) =>
      new Promise<Response>((r) => {
        const ev = { ...(body as unknown as CalendarEvent), id: 100, originalStart: null }
        finish = (res) => {
          stored.push(ev)
          r(res)
        }
      })
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), '保存中の予定')
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await q().findByRole('button', { name: '保存中…' })
    expect((q().getByRole('button', { name: '閉じる' }) as HTMLButtonElement).disabled).toBe(true)
    expect((q().getByRole('button', { name: 'キャンセル' }) as HTMLButtonElement).disabled).toBe(true)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    finish(json({ id: 100 }, 201))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByRole('button', { name: /保存中の予定/ })
  })

  it('予定を読み込めていない間に保存したら、「読み込み中」を経て取り直す', async () => {
    let failRead = true
    const base = addApi()
    handler = (url, init) =>
      url.pathname === '/api/events' && init?.method !== 'POST' && failRead ? json({}, 500) : base(url, init)
    renderApp()
    await screen.findByText('予定を読み込めませんでした')
    await fireEvent.click(screen.getByRole('button', { name: '＋予定を追加' }))
    await fireEvent.update(q().getByLabelText(/タイトル/), '失敗中の追加')
    failRead = false
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByRole('button', { name: /失敗中の追加/ })
    expect(screen.queryByText('予定を読み込めませんでした')).toBeNull()
  })

  it('タイトル101文字は切り詰めずに、欄の下に理由を表示する', async () => {
    await openAdd()
    await fireEvent.update(q().getByLabelText(/タイトル/), 'あ'.repeat(101))
    await fireEvent.click(q().getByRole('button', { name: '保存' }))
    expect(q().getByText('タイトルは100文字以内で入力してください。')).toBeTruthy()
    expect(value('タイトル*')).toHaveLength(101)
    expect(posts).toHaveLength(0)
  })

  describe('空いている日付・時間帯を選んで開く（画面設計書 第4.2・4.3節）', () => {
    const cell = (key: string) => document.querySelector<HTMLElement>(`td[data-date="${key}"]`)!
    const column = (key: string) => document.querySelector<HTMLElement>(`.day-col[data-date="${key}"]`)!
    const allDayCell = (key: string) => document.querySelector<HTMLElement>(`.all-day-cell[data-date="${key}"]`)!
    /** 列の上端を top に置いたときに、上端から y px の位置を押す（jsdom は配置を計算しないため位置をまねる） */
    async function clickColumn(el: HTMLElement, y: number, top = 0) {
      el.getBoundingClientRect = () => ({ top, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) })
      await fireEvent.click(el, { clientY: top + y })
    }
    async function showView(name: '週' | '日') {
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByRole('button', { name }))
      await screen.findByTestId('time-scroller')
    }

    it('月表示で日付の空いている部分を選ぶと、その日の次の正時から1時間で開く（前後の月の日付も）', async () => {
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(cell('2026-12-3'))
      expect(value('開始日')).toBe('2026-12-03')
      expect(value('開始時刻')).toBe('11:00')
      expect(value('終了日')).toBe('2026-12-03')
      expect(value('終了時刻')).toBe('12:00')
      expect((q().getByLabelText('終日') as HTMLInputElement).checked).toBe(false)
      expect(document.activeElement).toBe(q().getByLabelText(/タイトル/))
      await fireEvent.click(q().getByRole('button', { name: 'キャンセル' }))
      await fireEvent.click(cell('2027-1-2'))
      expect(value('開始日')).toBe('2027-01-02')
    })

    it('月表示で予定・日付の数字・「他N件」を選んでも追加は開かず、本来の動作をする', async () => {
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByRole('button', { name: /会議/ }))
      expect(screen.queryByRole('dialog', { name: '予定を追加' })).toBeNull()
      expect(screen.getByRole('dialog')).toBeTruthy()
      await fireEvent.keyDown(document, { key: 'Escape' })
      await fireEvent.click(screen.getByRole('button', { name: /他1件/ }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(heading()).toBe('2026年12月5日（土）')
    })

    it('月表示の日付の数字では追加を開かず日表示へ移る', async () => {
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByRole('button', { name: '12月3日の日表示' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(heading()).toBe('2026年12月3日（木）')
    })

    it('週表示の時間軸を選ぶと、30分単位に切り捨てた時刻から1時間で開く', async () => {
      await showView('週')
      await clickColumn(column('2026-12-2'), 10.9 * 48) // 10:54
      expect(value('開始日')).toBe('2026-12-02')
      expect(value('開始時刻')).toBe('10:30')
      expect(value('終了時刻')).toBe('11:30')
    })

    it('現在時刻の線の上を押しても、空いている時間帯として開く', async () => {
      await showView('週')
      const line = screen.getByTestId('now-line')
      column('2026-12-5').getBoundingClientRect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) })
      await fireEvent.click(line, { clientY: 10 * 48 })
      expect([value('開始日'), value('開始時刻')]).toEqual(['2026-12-05', '10:00'])
    })

    it('スクロールした後（列の上端が −384px）も、押した位置の時刻で開く', async () => {
      await showView('週')
      // 画面上の上から100pxの位置 = 列の上端から484px = 10:05
      await clickColumn(column('2026-12-1'), 484, -384)
      expect(value('開始時刻')).toBe('10:00')
      expect(value('終了時刻')).toBe('11:00')
    })

    it('時間軸の23:30以降は翌0:30まで、列の下端（24:00）も23:30から', async () => {
      await showView('週')
      await clickColumn(column('2026-12-5'), 23.75 * 48)
      expect([value('開始日'), value('開始時刻'), value('終了日'), value('終了時刻')]).toEqual([
        '2026-12-05', '23:30', '2026-12-06', '00:30',
      ])
      await fireEvent.click(q().getByRole('button', { name: 'キャンセル' }))
      await clickColumn(column('2026-12-5'), 24 * 48)
      expect(value('開始時刻')).toBe('23:30')
    })

    it('時間軸の予定の枠を選んでも追加は開かず、詳細を開く', async () => {
      await showView('週')
      const block = within(column('2026-12-5')).getByRole('button', { name: /昼食/ })
      await fireEvent.click(block)
      expect(screen.queryByRole('dialog', { name: '予定を追加' })).toBeNull()
      expect(screen.getByRole('dialog')).toBeTruthy()
    })

    it('週表示の終日欄の空き部分を選ぶと、その日の終日予定で開く。帯を選ぶと詳細を開く', async () => {
      await showView('週')
      await fireEvent.click(allDayCell('2026-12-3'))
      expect((q().getByLabelText('終日') as HTMLInputElement).checked).toBe(true)
      expect(value('開始日')).toBe('2026-12-03')
      expect(value('終了日')).toBe('2026-12-03')
      await fireEvent.click(q().getByRole('button', { name: 'キャンセル' }))
      await fireEvent.click(screen.getByRole('button', { name: /出張/ }))
      expect(screen.queryByRole('dialog', { name: '予定を追加' })).toBeNull()
    })

    it('日表示の時間軸・終日欄でも、表示中の日で開く', async () => {
      await showView('日')
      await clickColumn(column('2026-12-5'), 14 * 48)
      expect([value('開始日'), value('開始時刻')]).toEqual(['2026-12-05', '14:00'])
      await fireEvent.click(q().getByRole('button', { name: 'キャンセル' }))
      await fireEvent.click(allDayCell('2026-12-5'))
      expect(value('開始日')).toBe('2026-12-05')
      expect((q().getByLabelText('終日') as HTMLInputElement).checked).toBe(true)
    })

    it('空き部分から開いて保存すると、初期値どおりに送って閉じる', async () => {
      await showView('週')
      await clickColumn(column('2026-12-2'), 10.5 * 48)
      await fireEvent.update(q().getByLabelText(/タイトル/), '面談')
      await fireEvent.click(q().getByRole('button', { name: '保存' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(posts[0]!.body).toMatchObject({
        title: '面談',
        allDay: false,
        start: '2026-12-02T10:30:00+09:00',
        end: '2026-12-02T11:30:00+09:00',
      })
      // 空き部分はフォーカスを受けないため、閉じた後は body のまま
      expect(document.activeElement).toBe(document.body)
      await screen.findByRole('button', { name: /面談/ })

      await fireEvent.click(allDayCell('2026-12-4'))
      await fireEvent.update(q().getByLabelText(/タイトル/), '休暇')
      await fireEvent.click(q().getByRole('button', { name: '保存' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(posts[1]!.body).toMatchObject({ allDay: true, start: '2026-12-04', end: '2026-12-04' })
    })
  })
})
