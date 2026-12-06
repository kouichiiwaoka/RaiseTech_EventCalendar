import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import type { CalendarEvent } from '../lib/api'
import {
  eventUrls,
  fetchMock,
  heading,
  json,
  okApi,
  renderApp,
  sampleEvents,
  setHandler,
  setupAppTest,
  type Handler,
} from './appTestHelpers'

// 予定の追加（MDL-02）

setupAppTest()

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
    setHandler(addApi())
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
    setHandler((url, init) => (url.pathname === '/api/categories' ? json([]) : base(url, init)))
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
    setHandler((url, init) => {
      if (url.pathname === '/api/events' && init?.method !== 'POST' && !releaseOld) {
        return new Promise<Response>((r) => (releaseOld = () => r(json(oldList))))
      }
      return base(url, init)
    })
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
    setHandler((url, init) =>
      url.pathname === '/api/events' && init?.method !== 'POST' && failRead ? json({}, 500) : base(url, init))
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
