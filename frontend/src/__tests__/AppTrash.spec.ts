import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import App from '../App.vue'
import type { CalendarEvent, TrashItem } from '../lib/api'

// ゴミ箱から予定を元に戻し、カレンダーへ反映する（#63、画面設計書 第9章）

// 日本時間 2026-12-05（土）10:00
const now = () => new Date('2026-12-05T01:00:00Z')

const meeting: CalendarEvent = {
  id: 2,
  originalStart: null,
  title: '会議',
  description: null,
  allDay: false,
  start: '2026-12-03T10:00:00+09:00',
  end: '2026-12-03T11:00:00+09:00',
  categoryId: 1,
  repeat: null,
}
let stored: CalendarEvent[]
let trash: TrashItem[]
let failEvents: boolean

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function api(url: URL, init?: RequestInit): Response {
  const method = init?.method ?? 'GET'
  if (url.pathname === '/api/categories') return json([{ id: 1, name: '仕事', color: 'blue' }])
  if (url.pathname === '/api/trash') return json(trash)
  const m = url.pathname.match(/^\/api\/events\/(\d+)\/restore$/)
  if (m && method === 'POST') {
    const item = trash.find((x) => x.id === Number(m[1]))
    if (!item) return json({ error: { code: 'not_found', message: 'x' } }, 404)
    trash = trash.filter((x) => x !== item)
    const { deletedAt: _d, purgeOn: _p, ...ev } = item
    stored = [...stored, ev]
    return json(ev)
  }
  if (failEvents) return json({}, 500)
  return json(stored)
}

beforeEach(() => {
  stored = []
  trash = [{ ...meeting, deletedAt: '2026-12-04T09:00:00+09:00', purgeOn: '2027-01-03' }]
  failEvents = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => api(new URL(String(input), 'http://localhost'), init)),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const trashButton = () => screen.getByRole('button', { name: 'ゴミ箱' }) as HTMLButtonElement

async function openTrash() {
  await screen.findByRole('table')
  // jsdom ではクリックでフォーカスが移らないため、押す前に移しておく
  trashButton().focus()
  await fireEvent.click(trashButton())
  return within(screen.getByRole('dialog', { name: 'ゴミ箱' }))
}

describe('ゴミ箱（App）', () => {
  it('読み込みが終わるまで「ゴミ箱」は押せない。開くと背面を操作できず、Esc で閉じるとボタンへ戻る', async () => {
    render(App, { props: { now } })
    expect(trashButton().disabled).toBe(true)
    await openTrash()
    expect(document.querySelector('.calendar')?.hasAttribute('inert')).toBe(true)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'ゴミ箱' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(trashButton()))
  })

  it('元に戻すと、ゴミ箱から消えてカレンダーに予定が表示される', async () => {
    render(App, { props: { now } })
    const t = await openTrash()
    // 開いたら×、復元確認を開いたら「元に戻す」にフォーカスする
    await waitFor(() => expect(document.activeElement).toBe(t.getByRole('button', { name: '閉じる' })))
    expect(screen.queryByRole('button', { name: /会議、/ })).toBeNull()
    await fireEvent.click(await t.findByRole('button', { name: '会議を元に戻す' }))
    const confirm = within(screen.getByRole('dialog', { name: '予定の復元' }))
    await waitFor(() => expect(document.activeElement).toBe(confirm.getByRole('button', { name: '元に戻す' })))
    await fireEvent.click(within(screen.getByRole('dialog', { name: '予定の復元' })).getByRole('button', { name: '元に戻す' }))
    await t.findByText('ゴミ箱は空です')
    await waitFor(() => expect(document.querySelector('.calendar')?.textContent).toContain('会議'))
  })

  it('復元後にカレンダーの取得が失敗しても、復元は成功として扱い、閉じると再取得の失敗表示が見える', async () => {
    render(App, { props: { now } })
    const t = await openTrash()
    failEvents = true
    await fireEvent.click(await t.findByRole('button', { name: '会議を元に戻す' }))
    await fireEvent.click(within(screen.getByRole('dialog', { name: '予定の復元' })).getByRole('button', { name: '元に戻す' }))
    await t.findByText('ゴミ箱は空です')
    expect(screen.queryByText('元に戻せませんでした。')).toBeNull()
    await fireEvent.keyDown(document, { key: 'Escape' })
    await screen.findByText(/最新の予定を取得できませんでした/)
  })

  it('対象がゴミ箱に無かったら、知らせを出してカレンダーを取り直す', async () => {
    render(App, { props: { now } })
    const t = await openTrash()
    await t.findByRole('button', { name: '会議を元に戻す' })
    // 別の経路で戻された
    trash = []
    stored = [meeting]
    await fireEvent.click(t.getByRole('button', { name: '会議を元に戻す' }))
    await fireEvent.click(within(screen.getByRole('dialog', { name: '予定の復元' })).getByRole('button', { name: '元に戻す' }))
    await t.findByText('この予定はゴミ箱にありません。')
    await waitFor(() => expect(document.querySelector('.calendar')?.textContent).toContain('会議'))
  })
})
