import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue'
import RestoreEventDialog from '../RestoreEventDialog.vue'
import type { TrashItem } from '../../lib/api'

// 予定の復元確認（画面設計書 第9.1節 MDL-09）

const single: TrashItem = {
  id: 1,
  originalStart: null,
  title: '歯医者',
  description: null,
  allDay: false,
  start: '2026-12-03T10:00:00+09:00',
  end: '2026-12-03T11:00:00+09:00',
  categoryId: 1,
  repeat: null,
  deletedAt: '2026-12-01T09:30:00+09:00',
  purgeOn: '2026-12-31',
}
const whole: TrashItem = {
  ...single,
  id: 2,
  title: '定例',
  repeat: { type: 'weekly', weekdays: ['TH'], endType: 'count', until: null, count: 10 },
}
const occurrence: TrashItem = { ...whole, id: 3, originalStart: '2026-12-10T10:00:00+09:00', start: '2026-12-10T10:00:00+09:00', end: '2026-12-10T11:00:00+09:00' }
const allDayOcc: TrashItem = {
  ...single,
  id: 4,
  allDay: true,
  start: '2026-12-12',
  end: '2026-12-12',
  originalStart: '2026-12-12',
  repeat: { type: 'daily', weekdays: null, endType: 'none', until: null, count: null },
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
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

const submit = () => screen.getByRole('button', { name: /^元に戻/ }) as HTMLButtonElement
const cancel = () => screen.getByRole('button', { name: 'キャンセル' }) as HTMLButtonElement

describe('RestoreEventDialog', () => {
  it('単発の予定は、タイトル・日時と確認の文言を出し、繰り返しの添え書きは出さない。', () => {
    stubFetch(() => json({}))
    render(RestoreEventDialog, { props: { item: single } })
    expect(screen.getByTestId('restore-target').textContent).toContain('歯医者')
    expect(screen.getByTestId('restore-when').textContent).toBe('2026年12月3日（木） 10:00〜11:00')
    expect(screen.getByText('この予定をカレンダーに戻しますか？')).toBeTruthy()
    expect(screen.queryByText(/この予定のみで変更・削除した回も/)).toBeNull()
    expect(screen.queryByText(/元のカテゴリ/)).toBeNull()
    // 開いたときのフォーカスは AppTrash.spec.ts で確かめる（単体の描画では、マウント時に文書へつながっていないため）
  })

  it('繰り返し全体は（繰り返し）と繰り返しの内容、添え書きを出す', () => {
    stubFetch(() => json({}))
    render(RestoreEventDialog, { props: { item: whole } })
    expect(screen.getByTestId('restore-target').textContent).toContain('定例（繰り返し）')
    expect(screen.getByTestId('restore-repeat').textContent).toBe('繰り返し：毎週 木曜日（10回）')
    expect(screen.getByText('この予定のみで変更・削除した回も、削除前のとおりに戻ります。')).toBeTruthy()
  })

  it('回は（この回のみ）を付け、occurrence をエンコードして送る。送信中は押せず Esc も受けない', async () => {
    let resolve!: (r: Response) => void
    const mock = stubFetch(() => new Promise((r) => (resolve = r)))
    const { emitted } = render(RestoreEventDialog, { props: { item: occurrence } })
    expect(screen.getByTestId('restore-target').textContent).toContain('定例（この回のみ）')
    expect(screen.queryByTestId('restore-repeat')).toBeNull()
    expect(screen.queryByText(/この予定のみで変更・削除した回も/)).toBeNull()
    await fireEvent.click(submit())
    await fireEvent.click(submit())
    expect(mock).toHaveBeenCalledTimes(1)
    expect(mock.mock.calls[0]).toEqual([
      '/api/events/3/restore?occurrence=2026-12-10T10%3A00%3A00%2B09%3A00',
      expect.objectContaining({ method: 'POST' }),
    ])
    expect(submit().disabled).toBe(true)
    expect(cancel().disabled).toBe(true)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(emitted().cancel).toBeUndefined()
    resolve(json({ ...occurrence }))
    await waitFor(() => expect(emitted().restored).toHaveLength(1))
  })

  it('終日の回は日付で送る', async () => {
    const mock = stubFetch(() => json({}))
    render(RestoreEventDialog, { props: { item: allDayOcc } })
    await fireEvent.click(submit())
    expect(mock.mock.calls[0]![0]).toBe('/api/events/4/restore?occurrence=2026-12-12')
  })

  it('失敗したら「元に戻せませんでした。」を出し、再び押せる', async () => {
    let fail = true
    stubFetch(() => (fail ? json({ error: { code: 'internal_error', message: 'x' } }, 500) : json(single)))
    const { emitted } = render(RestoreEventDialog, { props: { item: single } })
    await fireEvent.click(submit())
    await screen.findByText('元に戻せませんでした。')
    expect(submit().disabled).toBe(false)
    fail = false
    await fireEvent.click(submit())
    await waitFor(() => expect(emitted().restored).toHaveLength(1))
  })

  it('404 は missing を通知する', async () => {
    stubFetch(() => json({ error: { code: 'not_found', message: 'x' } }, 404))
    const { emitted } = render(RestoreEventDialog, { props: { item: single } })
    await fireEvent.click(submit())
    await waitFor(() => expect(emitted().missing).toHaveLength(1))
    expect(screen.queryByText('元に戻せませんでした。')).toBeNull()
  })

  it('キャンセル・Esc では送らずに cancel を通知する', async () => {
    const mock = stubFetch(() => json({}))
    const { emitted } = render(RestoreEventDialog, { props: { item: single } })
    await fireEvent.click(cancel())
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(emitted().cancel).toHaveLength(2)
    expect(mock).not.toHaveBeenCalled()
  })
})
