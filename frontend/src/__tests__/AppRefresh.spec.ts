import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/vue'
import {
  eventUrls,
  heading,
  json,
  lastSignal,
  makeEvent,
  okApi,
  renderApp,
  setHandler,
  setupAppTest,
  t,
} from './appTestHelpers'

// 画面の定期更新（F-16）

setupAppTest()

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

    setHandler(okApi([
      makeEvent(2, '会議（変更）', t('2026-12-03', '10:00'), t('2026-12-03', '11:00'), 1),
      makeEvent(7, '新しい予定', t('2026-12-10', '10:00'), t('2026-12-10', '11:00')),
    ]))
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
    setHandler(() => new Promise<Response>(() => {}))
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
    setHandler(okApi([]))
    setVisibility('visible')
    await waitFor(() => expect(screen.queryByText('会議')).toBeNull())
    expect(eventCalls()).toBe(2)
  })

  it('再取得に失敗したら予定を残したまま警告と「再試行」を出し、再試行の成功で消す', async () => {
    renderApp()
    await screen.findByText('会議')
    setHandler(() => json({ error: 'x' }, 500))
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())
    expect(screen.getByText('会議')).toBeTruthy()
    expect(screen.queryByText('予定を読み込めませんでした')).toBeNull()

    // 再試行の途中も警告は消さず、再試行も失敗すれば警告は残る
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    setHandler(async () => {
      await gate
      return json({ error: 'x' }, 500)
    })
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await waitFor(() => expect(eventCalls()).toBe(3))
    expect(warning()).toBeTruthy()
    release()
    await flush()
    // 再試行が終わっていれば次の再試行を出せる（進行中は重ねて出さない）
    setHandler(() => new Promise<Response>(() => {}))
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    expect(eventCalls()).toBe(4)
    expect(warning()).toBeTruthy()
  })

  it('再取得の進行中に「再試行」を押すと、進行中の要求を中断して直ちに取り直す', async () => {
    renderApp()
    await screen.findByText('会議')
    setHandler(() => json({ error: 'x' }, 500))
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())

    // 1回目の再試行は応答が返らないまま進行中になる
    setHandler(() => new Promise<Response>(() => {}))
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    expect(eventCalls()).toBe(3)
    const first = lastSignal()

    // 進行中にもう一度押すと、前の要求を中断して新しい要求を出す
    setHandler(okApi([makeEvent(8, '再試行の結果', t('2026-12-10', '10:00'), t('2026-12-10', '11:00'))]))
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
    setHandler(() => json({ error: 'x' }, 500))
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())

    setHandler(() => new Promise<Response>(() => {}))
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
    setHandler(() => json({ error: 'x' }, 500))
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())
    setHandler(okApi())
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await waitFor(() => expect(warning()).toBeNull())
    expect(screen.getByText('会議')).toBeTruthy()
  })

  it('次の定期更新が成功しても警告を消す', async () => {
    renderApp()
    await screen.findByText('会議')
    setHandler(() => Promise.reject(new TypeError('network')))
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeTruthy())
    setHandler(okApi())
    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warning()).toBeNull())
  })

  it('再取得の途中で期間を移動しても警告を出さず、移動先を表示する', async () => {
    renderApp()
    await screen.findByText('会議')
    const ok = okApi()
    setHandler((url) =>
      url.searchParams.get('from') === '2026-11-29'
        ? new Promise<Response>(() => {})
        : ok(url))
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
    setHandler(() => new Promise<Response>(() => {}))
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    expect(screen.getByText('読み込み中')).toBeTruthy()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(eventCalls()).toBe(2)
    cleanup()

    setHandler(okApi())
    renderApp()
    await screen.findByText('会議')
    setHandler(() => json({ error: 'x' }, 500))
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await screen.findByText('予定を読み込めませんでした')
    expect(warning()).toBeNull()
  })

  it('再取得の進行中は新しい再取得を重ねて出さない', async () => {
    renderApp()
    await screen.findByText('会議')
    setHandler(() => new Promise<Response>(() => {}))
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
    setHandler(() => new Promise<Response>(() => {}))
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
