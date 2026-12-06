import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import type { CalendarEvent } from '../lib/api'
import {
  json,
  makeEvent,
  okApi,
  renderApp,
  sampleEvents,
  setHandler,
  setupAppTest,
  t,
  type Handler,
} from './appTestHelpers'

// 予定詳細（MDL-01）

setupAppTest()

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
    setHandler(okApi([
      {
        ...makeEvent(40, '定例', t('2026-12-07', '09:00'), t('2026-12-07', '09:30')),
        originalStart: t('2026-12-07', '09:00'),
        description: '1行目\n2行目',
        repeat: { type: 'weekly', weekdays: ['MO', 'WE'], endType: 'count', until: null, count: 10 },
        modified: true,
      },
      makeEvent(41, '不明', '2026-12-09', '2026-12-09', 999),
    ]))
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
      setHandler(detailApi(list))
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByText('会議'))
    }
    const deletedMessage = () => within(dialog()).queryByText('この予定は削除されました')

    it('予定が更新されたら詳細の表示も新しい内容にする', async () => {
      await openMeeting()
      setHandler(detailApi([
        { ...makeEvent(2, '会議（変更）', t('2026-12-03', '13:00'), t('2026-12-03', '14:00'), 1), description: '議題' },
      ]))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(within(dialog()).getByRole('heading', { name: '会議（変更）' })).toBeTruthy()
      expect(field('detail-when')).toBe('2026年12月3日（木） 13:00〜14:00')
      expect(field('detail-description')).toBe('議題')
      expect(deletedMessage()).toBeNull()
    })

    it('一覧から消え、予定の取得が404なら「この予定は削除されました」を出し、編集・削除を押せなくする', async () => {
      await openMeeting()
      setHandler(detailApi([]))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()?.getAttribute('role')).toBe('status')
      expect((within(dialog()).getByRole('button', { name: '編集' }) as HTMLButtonElement).disabled).toBe(true)
      expect((within(dialog()).getByRole('button', { name: '削除' }) as HTMLButtonElement).disabled).toBe(true)
      expect(within(dialog()).getByRole('heading', { name: '会議' })).toBeTruthy()
    })

    it('一覧から消えても予定を取得できれば（期間の外へ移動）、削除とせず内容を更新する', async () => {
      await openMeeting()
      setHandler(detailApi([], {
        get: () => json(makeEvent(2, '会議', t('2027-02-03', '10:00'), t('2027-02-03', '11:00'), 1)),
      }))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
      expect(field('detail-when')).toBe('2027年2月3日（水） 10:00〜11:00')

      // 次の更新でも一覧に無いが、取得できる間は削除としない。後から削除されれば削除と表示する
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
      expect(field('detail-when')).toBe('2027年2月3日（水） 10:00〜11:00')
      setHandler(detailApi([]))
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
      setHandler(detailApi([occ]))
      renderApp()
      await screen.findByRole('table')
      await fireEvent.click(screen.getByText('朝会'))

      // ゴミ箱に無い（別の回だけがある）：前の表示を保つ
      setHandler(detailApi([], { get: () => json(parent), trash: [{ ...occ, originalStart: t('2026-12-09', '09:00') }] }))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
      expect(field('detail-when')).toBe('2026年12月8日（火） 9:00〜9:30')

      // ゴミ箱にその回がある：削除
      setHandler(detailApi([], { get: () => json(parent), trash: [occ] }))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).not.toBeNull()
    })

    it('再取得に失敗した場合や、確認の取得が404以外で失敗した場合は削除と表示しない', async () => {
      await openMeeting()
      setHandler(() => json({ error: 'x' }, 500))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()

      setHandler(detailApi([], { get: () => json({ error: 'x' }, 500) }))
      await vi.advanceTimersByTimeAsync(30_000)
      await flush()
      expect(deletedMessage()).toBeNull()
    })

    it('確認の取得中に閉じて別の予定を開いた場合、古い結果で削除と表示しない', async () => {
      await openMeeting()
      let respond404: () => void = () => {}
      setHandler(detailApi(sampleEvents.filter((e) => e.id !== 2), {
        get: () =>
          new Promise<Response>((resolve) => {
            respond404 = () => resolve(json({ error: { code: 'not_found' } }, 404))
          }),
      }))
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
