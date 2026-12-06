import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue'
import DeleteEventDialog from '../DeleteEventDialog.vue'
import type { CalendarEvent } from '../../lib/api'

// 一覧の外から取得した繰り返し予定（originalStart が無い）の削除確認（画面設計書 第7.3節）

const parent: CalendarEvent = {
  id: 10,
  originalStart: null,
  title: '定例',
  description: null,
  allDay: false,
  start: '2026-11-30T09:00:00+09:00',
  end: '2026-11-30T09:30:00+09:00',
  categoryId: null,
  repeat: { type: 'weekly', weekdays: ['MO'], endType: 'none', until: null, count: null },
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('DeleteEventDialog', () => {
  it('回を特定できない繰り返し予定は、範囲を選ばせず全体を削除することを示して送る', async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const { emitted } = render(DeleteEventDialog, { props: { event: parent } })
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByText('繰り返しのすべての予定を削除します。')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: '削除' }))
    await waitFor(() => expect(emitted().deleted).toHaveLength(1))
    expect(fetchMock.mock.calls).toEqual([['/api/events/10', expect.objectContaining({ method: 'DELETE' })]])
  })
})
