import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import TrashManager from '../TrashManager.vue'
import type { TrashItem } from '../../lib/api'

// ゴミ箱（画面設計書 第9章 MDL-08）

const today = { year: 2026, month: 12, day: 6 }
const categories = [{ id: 1, name: '仕事', color: 'blue' }]

const dentist: TrashItem = {
  id: 1,
  originalStart: '2026-12-03T10:00:00+09:00',
  title: '歯医者',
  description: null,
  allDay: false,
  start: '2026-12-03T10:00:00+09:00',
  end: '2026-12-03T11:00:00+09:00',
  categoryId: 1,
  repeat: { type: 'weekly', weekdays: ['TH'], endType: 'none', until: null, count: null },
  deletedAt: '2026-12-05T09:00:00+09:00',
  purgeOn: '2027-01-04',
}
const trip: TrashItem = {
  id: 2,
  originalStart: null,
  title: '出張',
  description: null,
  allDay: true,
  start: '2026-12-01',
  end: '2026-12-02',
  categoryId: null,
  repeat: null,
  deletedAt: '2026-11-20T08:00:00+09:00',
  purgeOn: '2026-12-20',
}
const standup: TrashItem = {
  ...trip,
  id: 3,
  title: '定例',
  allDay: false,
  start: '2026-11-02T09:00:00+09:00',
  end: '2026-11-02T09:30:00+09:00',
  categoryId: 99,
  repeat: { type: 'daily', weekdays: null, endType: 'count', until: null, count: 5 },
  deletedAt: '2026-11-10T08:00:00+09:00',
  purgeOn: '2026-12-10',
}
/** 繰り返し全体を戻したときに現れる、前に「この予定のみ」で消していた回 */
const standupOcc: TrashItem = { ...standup, originalStart: standup.start, repeat: standup.repeat, deletedAt: '2026-11-03T08:00:00+09:00', purgeOn: '2026-12-03' }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
function stubFetch(handler: Handler) {
  const mock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input, init) =>
    handler(String(input), init),
  )
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const props = { categories, today }
const dialog = () => within(screen.getByRole('dialog', { name: 'ゴミ箱' }))
const rowKeys = () => screen.queryAllByTestId(/^trash-\d/).map((el) => el.dataset.testid)
const restoreButton = (name: string) => screen.getByRole('button', { name: `${name}を元に戻す` })

describe('TrashManager', () => {
  it('読み込み中を出してから、APIの順で行を表示する。行の文言と色、完全に削除するボタンは無い', async () => {
    stubFetch(() => json([dentist, trip, standup]))
    render(TrashManager, { props })
    expect(screen.getByText('読み込み中')).toBeTruthy()
    await screen.findByText('歯医者')
    expect(screen.getByText('削除した予定は30日後に完全に削除されます。')).toBeTruthy()
    expect(rowKeys()).toEqual(['trash-1-2026-12-03T10:00:00+09:00', 'trash-2-', 'trash-3-'])

    const [r1, r2, r3] = screen.getAllByRole('listitem')
    expect(r1!.textContent).toContain('歯医者（この回のみ）')
    expect(within(r1!).getByTestId('trash-when').textContent?.trim()).toBe('2026年12月3日（木） 10:00〜11:00')
    expect(within(r1!).getByTestId('trash-dates').textContent).toBe('12月5日に削除・2027年1月4日に完全に削除')
    expect(r1!.querySelector('.mark')?.getAttribute('style')).toContain('rgb(21, 101, 192)') // 青 #1565C0

    expect(r2!.querySelector('.name')?.textContent).toBe('出張')
    expect(within(r2!).getByTestId('trash-when').textContent?.trim()).toBe('2026年12月1日（火）〜12月2日（水） 終日')
    expect(r2!.querySelector('.mark')?.getAttribute('style')).toContain('rgb(97, 97, 97)') // 灰色 #616161

    expect(r3!.textContent).toContain('定例（繰り返し）')
    expect(within(r3!).getByTestId('trash-when').textContent?.trim()).toBe('2026年11月2日（月） 9:00〜9:30（毎日（5回））')
    // 一覧に無いカテゴリは灰色
    expect(r3!.querySelector('.mark')?.getAttribute('style')).toContain('rgb(97, 97, 97)')

    expect(dialog().getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['×', '元に戻す', '元に戻す', '元に戻す'])
  })

  it('空なら「ゴミ箱は空です」', async () => {
    stubFetch(() => json([]))
    render(TrashManager, { props })
    expect(await screen.findByText('ゴミ箱は空です')).toBeTruthy()
  })

  it('取得に失敗したら文言と再読み込みを出し、押すと取り直す', async () => {
    let fail = true
    stubFetch(() => (fail ? json({}, 500) : json([trip])))
    render(TrashManager, { props })
    await screen.findByText('ゴミ箱を読み込めませんでした')
    fail = false
    await fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))
    expect(await screen.findByText('出張')).toBeTruthy()
  })

  it('閉じたら進行中の取得を中断する', async () => {
    let signal: AbortSignal | undefined
    stubFetch((_url, init) => {
      signal = init?.signal ?? undefined
      return new Promise(() => {})
    })
    const { unmount } = render(TrashManager, { props })
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('元に戻すで復元確認を開き、その間ゴミ箱は操作できない。キャンセルで押した行のボタンへ戻る', async () => {
    const mock = stubFetch(() => json([dentist, trip]))
    render(TrashManager, { props })
    await fireEvent.click(await screen.findByRole('button', { name: '出張を元に戻す' }))
    expect(screen.getByRole('dialog', { name: '予定の復元' })).toBeTruthy()
    expect(document.querySelector('[aria-labelledby="trash-title"]')?.hasAttribute('inert')).toBe(true)
    // Esc は復元確認だけを閉じる
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '予定の復元' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'ゴミ箱' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(restoreButton('出張')))
    expect(mock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
  })

  it('復元に成功したら行を消して restored を通知し、一覧を取り直す（前に消した回が現れる）。入力位置は同じ位置の行へ', async () => {
    let trash = [standup, trip]
    stubFetch((url, init) => {
      if (init?.method === 'POST') {
        trash = [trip, standupOcc]
        return json({ ...standup })
      }
      return json(trash)
    })
    const { emitted } = render(TrashManager, { props })
    await fireEvent.click(await screen.findByRole('button', { name: '定例（繰り返し）を元に戻す' }))
    await fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await waitFor(() => expect(emitted().restored).toHaveLength(1))
    await waitFor(() => expect(rowKeys()).toEqual(['trash-2-', `trash-3-${standupOcc.originalStart}`]))
    expect(screen.queryByRole('dialog', { name: '予定の復元' })).toBeNull()
    expect(document.activeElement).toBe(restoreButton('出張'))
  })

  it('最後の行を戻したら、入力位置は前の行の「元に戻す」へ移る', async () => {
    let trash = [dentist, trip]
    stubFetch((_url, init) => {
      if (init?.method === 'POST') {
        trash = [dentist]
        return json(trip)
      }
      return json(trash)
    })
    render(TrashManager, { props })
    await fireEvent.click(await screen.findByRole('button', { name: '出張を元に戻す' }))
    await fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await waitFor(() => expect(rowKeys()).toEqual([`trash-1-${dentist.originalStart}`]))
    expect(document.activeElement).toBe(restoreButton('歯医者（この回のみ）'))
  })

  it('取り直しが重なったら、後から届いた古い応答で一覧を上書きしない', async () => {
    const gets: ((r: Response) => void)[] = []
    let posts = 0
    stubFetch((_url, init) => {
      if (init?.method === 'POST') {
        posts++
        return json(posts === 1 ? trip : standup)
      }
      if (gets.length === 0) {
        gets.push(() => {})
        return json([trip, standup, dentist])
      }
      return new Promise((r) => gets.push(r))
    })
    render(TrashManager, { props })
    await fireEvent.click(await screen.findByRole('button', { name: '出張を元に戻す' }))
    await fireEvent.click(within(screen.getByRole('dialog', { name: '予定の復元' })).getByRole('button', { name: '元に戻す' }))
    // 1回目の復元の後の取り直し（gets[1]）が終わらないうちに、2回目を戻す
    await waitFor(() => expect(gets).toHaveLength(2))
    await fireEvent.click(screen.getByRole('button', { name: '定例（繰り返し）を元に戻す' }))
    await fireEvent.click(within(screen.getByRole('dialog', { name: '予定の復元' })).getByRole('button', { name: '元に戻す' }))
    await waitFor(() => expect(gets).toHaveLength(3))
    gets[2]!(json([dentist]))
    await waitFor(() => expect(rowKeys()).toEqual([`trash-1-${dentist.originalStart}`]))
    // 古い応答が後から届いても使わない
    gets[1]!(json([trip, standup, dentist]))
    await new Promise((r) => setTimeout(r, 20))
    expect(rowKeys()).toEqual([`trash-1-${dentist.originalStart}`])
  })

  it('最後の1件を戻したら、入力位置は×へ移り「ゴミ箱は空です」になる', async () => {
    let trash = [trip]
    stubFetch((_url, init) => {
      if (init?.method === 'POST') {
        trash = []
        return json(trip)
      }
      return json(trash)
    })
    render(TrashManager, { props })
    await fireEvent.click(await screen.findByRole('button', { name: '出張を元に戻す' }))
    await fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await screen.findByText('ゴミ箱は空です')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '閉じる' }))
  })

  it('404 なら復元確認を閉じて知らせを出し、missing を通知する。取り直しにも失敗したら両方を出す', async () => {
    let failGet = false
    stubFetch((_url, init) => {
      if (init?.method === 'POST') {
        failGet = true
        return json({ error: { code: 'not_found', message: 'x' } }, 404)
      }
      return failGet ? json({}, 500) : json([trip, dentist])
    })
    const { emitted } = render(TrashManager, { props })
    await fireEvent.click(await screen.findByRole('button', { name: '出張を元に戻す' }))
    await fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await screen.findByText('この予定はゴミ箱にありません。')
    expect(emitted().missing).toHaveLength(1)
    expect(screen.queryByRole('dialog', { name: '予定の復元' })).toBeNull()
    await screen.findByText('ゴミ箱を読み込めませんでした')
    expect(screen.getByText('この予定はゴミ箱にありません。')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '閉じる' }))
  })

  it('×・Esc で close を通知する', async () => {
    stubFetch(() => json([]))
    const { emitted } = render(TrashManager, { props })
    await fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(emitted().close).toHaveLength(2)
  })
})
