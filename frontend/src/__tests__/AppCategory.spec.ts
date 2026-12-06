import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import App from '../App.vue'
import type { CalendarEvent, Category } from '../lib/api'

// カテゴリ管理からの保存を、カレンダーの色と予定の追加の選択肢へ反映する（#61、画面設計書 第8章）

// 日本時間 2026-12-05（土）10:00
const now = () => new Date('2026-12-05T01:00:00Z')
let categories: Category[]
let stored: CalendarEvent[]
let nextId: number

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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** true なら一覧の取得（GET）を失敗させる（保存後の取り直しを待たずに反映することを確かめるため） */
let failGets: boolean
/** true ならカテゴリの変更を 404 にし、そのカテゴリを一覧から消す（別の経路で削除された場合） */
let putMissing: boolean

/** カテゴリのAPIをまねて、categories・stored を書き換える */
function api(url: URL, init?: RequestInit): Response {
  const method = init?.method ?? 'GET'
  if (method === 'GET' && failGets && !url.pathname.endsWith('/usage')) return json({}, 500)
  const body = init?.body ? (JSON.parse(String(init.body)) as { name: string; color: string }) : null
  if (url.pathname === '/api/categories' && method === 'POST') {
    const c = { id: nextId++, ...body! }
    categories = [...categories, c]
    return json(c, 201)
  }
  if (url.pathname === '/api/categories') return json(categories)
  const usage = url.pathname.match(/^\/api\/categories\/(\d+)\/usage$/)
  if (usage) return json({ eventCount: stored.filter((e) => e.categoryId === Number(usage[1])).length })
  const m = url.pathname.match(/^\/api\/categories\/(\d+)$/)
  if (m && method === 'PUT' && putMissing) {
    categories = categories.filter((x) => x.id !== Number(m[1]))
    return json({ error: { code: 'not_found', message: 'x' } }, 404)
  }
  if (m && method === 'PUT') {
    const c = { id: Number(m[1]), ...body! }
    categories = categories.map((x) => (x.id === c.id ? c : x))
    return json(c)
  }
  if (m && method === 'DELETE') {
    const id = Number(m[1])
    categories = categories.filter((x) => x.id !== id)
    stored = stored.map((e) => (e.categoryId === id ? { ...e, categoryId: null } : e))
    return new Response(null, { status: 204 })
  }
  return json(stored)
}

beforeEach(() => {
  categories = [{ id: 1, name: '仕事', color: 'blue' }]
  stored = [meeting]
  nextId = 10
  failGets = false
  putMissing = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => api(new URL(String(input), 'http://localhost'), init)),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const meetingStyle = () => screen.getByText('会議').closest('li')?.getAttribute('style') ?? ''
const manager = () => within(screen.getByRole('dialog', { name: 'カテゴリ' }))
const categoryButton = () => screen.getByRole('button', { name: 'カテゴリ' }) as HTMLButtonElement

async function openManager() {
  await screen.findByRole('table')
  // jsdom ではクリックでフォーカスが移らないため、押す前に移しておく
  categoryButton().focus()
  await fireEvent.click(categoryButton())
  return manager()
}

describe('カテゴリ管理（App）', () => {
  it('読み込みが終わるまで「カテゴリ」は押せない。開くと背面を操作できず、Esc で閉じるとボタンへ戻る', async () => {
    render(App, { props: { now } })
    expect(categoryButton().disabled).toBe(true)
    await openManager()
    expect(document.querySelector('.calendar')?.hasAttribute('inert')).toBe(true)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'カテゴリ' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(categoryButton()))
  })

  it('色を変更して保存すると、カレンダーの予定の色に反映する', async () => {
    render(App, { props: { now } })
    const m = await openManager()
    expect(meetingStyle()).toContain('#1565C0') // 青
    await fireEvent.click(m.getByRole('button', { name: '仕事を編集' }))
    await fireEvent.click(within(screen.getByTestId('category-1')).getByRole('radio', { name: 'ピンク' }))
    await fireEvent.click(m.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(meetingStyle()).toContain('#AD1457')) // ピンク
  })

  it('保存後の取り直しに失敗しても、保存した内容を一覧・色・削除後の未設定に反映する', async () => {
    render(App, { props: { now } })
    const m = await openManager()
    failGets = true
    await fireEvent.click(m.getByRole('button', { name: '仕事を編集' }))
    await fireEvent.click(within(screen.getByTestId('category-1')).getByRole('radio', { name: 'ピンク' }))
    await fireEvent.click(m.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(meetingStyle()).toContain('#AD1457'))
    await fireEvent.update(m.getByLabelText('名前'), '趣味')
    await fireEvent.click(m.getByRole('button', { name: '追加' }))
    await waitFor(() => expect(m.getByText('趣味')).toBeTruthy())
    await fireEvent.click(m.getByRole('button', { name: '仕事を削除' }))
    await screen.findByText(/このカテゴリの予定1件/)
    await fireEvent.click(screen.getByRole('button', { name: '削除' }))
    await waitFor(() => expect(meetingStyle()).toContain('#616161'))
    expect(manager().queryByText('仕事')).toBeNull()
  })

  it('編集の対象が既に無い（404）ときは、取り直した後も知らせを残す', async () => {
    render(App, { props: { now } })
    const m = await openManager()
    putMissing = true
    await fireEvent.click(m.getByRole('button', { name: '仕事を編集' }))
    await fireEvent.click(m.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(manager().getByText('カテゴリはまだありません')).toBeTruthy())
    expect(manager().getByText('このカテゴリは削除されています。')).toBeTruthy()
  })

  it('追加・名前の変更が、予定の追加のカテゴリの選択肢に反映する', async () => {
    render(App, { props: { now } })
    const m = await openManager()
    await fireEvent.update(m.getByLabelText('名前'), '趣味')
    await fireEvent.click(m.getByRole('button', { name: '追加' }))
    await waitFor(() => expect(m.getByText('趣味')).toBeTruthy())
    await fireEvent.click(m.getByRole('button', { name: '仕事を編集' }))
    await fireEvent.update(within(screen.getByTestId('category-1')).getByLabelText('名前'), '本業')
    await fireEvent.click(m.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(m.getByText('本業')).toBeTruthy())
    await fireEvent.click(m.getByRole('button', { name: '閉じる' }))

    await fireEvent.click(screen.getByRole('button', { name: '＋予定を追加' }))
    const select = (await screen.findByRole('combobox', { name: 'カテゴリ' })) as HTMLSelectElement
    expect([...select.options].map((o) => o.textContent)).toEqual(['カテゴリ未設定', '本業', '趣味'])
  })

  it('削除すると、そのカテゴリの予定はカテゴリ未設定（灰色）として残る', async () => {
    render(App, { props: { now } })
    const m = await openManager()
    await fireEvent.click(m.getByRole('button', { name: '仕事を削除' }))
    await screen.findByText(/このカテゴリの予定1件/)
    await fireEvent.click(screen.getByRole('button', { name: '削除' }))
    await waitFor(() => expect(manager().getByText('カテゴリはまだありません')).toBeTruthy())
    await waitFor(() => expect(meetingStyle()).toContain('#616161'))
    await fireEvent.click(manager().getByRole('button', { name: '閉じる' }))
    await fireEvent.click(screen.getByText('会議'))
    expect(await screen.findByText('カテゴリ未設定')).toBeTruthy()
  })
})
