import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue'
import CategoryDeleteDialog from '../CategoryDeleteDialog.vue'

// カテゴリの削除確認（画面設計書 第8.1節 MDL-07）

const work = { id: 1, name: '仕事', color: 'blue' }
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
function stubFetch(handler: Handler) {
  const mock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input, init) => {
    return handler(String(input), init)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const deleteButton = () => screen.getByRole('button', { name: /^削除/ }) as HTMLButtonElement

describe('CategoryDeleteDialog', () => {
  it('開いたときに件数を取得し、仕様の文言で表示する。削除すると deleted を通知する', async () => {
    const mock = stubFetch((url, init) =>
      init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ eventCount: 2 }),
    )
    const { emitted } = render(CategoryDeleteDialog, { props: { category: work } })
    expect(screen.getByText('件数を確認中…')).toBeTruthy()
    expect(deleteButton().disabled).toBe(true)
    await waitFor(() =>
      expect(screen.getByTestId('delete-category-message').textContent?.trim()).toBe(
        'カテゴリ『仕事』を削除しますか？このカテゴリの予定2件は『カテゴリ未設定』になります。予定は削除されません。',
      ),
    )
    expect(mock.mock.calls[0]![0]).toBe('/api/categories/1/usage')
    await fireEvent.click(deleteButton())
    await waitFor(() => expect(emitted().deleted).toHaveLength(1))
    expect(mock.mock.calls[1]).toEqual(['/api/categories/1', expect.objectContaining({ method: 'DELETE' })])
  })

  it('件数を取得できなければ削除を押せず、再試行で取り直す', async () => {
    let fail = true
    stubFetch(() => (fail ? json({}, 500) : json({ eventCount: 0 })))
    render(CategoryDeleteDialog, { props: { category: work } })
    await screen.findByText('影響する予定の件数を確認できませんでした。')
    expect(deleteButton().disabled).toBe(true)
    fail = false
    await fireEvent.click(screen.getByRole('button', { name: '再試行' }))
    await waitFor(() => expect(screen.getByTestId('delete-category-message').textContent).toContain('予定0件'))
    expect(deleteButton().disabled).toBe(false)
  })

  it('既に無かった（404）ときは削除できたものとして扱う', async () => {
    stubFetch((url, init) => (init?.method === 'DELETE' ? json({ error: { code: 'not_found' } }, 404) : json({ eventCount: 1 })))
    const { emitted } = render(CategoryDeleteDialog, { props: { category: work } })
    await screen.findByTestId('delete-category-message')
    await fireEvent.click(deleteButton())
    await waitFor(() => expect(emitted().deleted).toHaveLength(1))
  })

  it('削除に失敗したら理由を表示し、もう一度押せる', async () => {
    let status = 500
    stubFetch((url, init) =>
      init?.method === 'DELETE' ? (status === 204 ? new Response(null, { status }) : json({}, status)) : json({ eventCount: 1 }),
    )
    const { emitted } = render(CategoryDeleteDialog, { props: { category: work } })
    await screen.findByTestId('delete-category-message')
    await fireEvent.click(deleteButton())
    await screen.findByText('削除できませんでした。')
    expect(emitted().deleted).toBeUndefined()
    status = 204
    await fireEvent.click(deleteButton())
    await waitFor(() => expect(emitted().deleted).toHaveLength(1))
  })

  it('送信中はキャンセルと Esc を受けない', async () => {
    let finish: (r: Response) => void = () => {}
    stubFetch((url, init) =>
      init?.method === 'DELETE' ? new Promise<Response>((r) => (finish = r)) : json({ eventCount: 1 }),
    )
    const { emitted } = render(CategoryDeleteDialog, { props: { category: work } })
    await screen.findByTestId('delete-category-message')
    await fireEvent.click(deleteButton())
    await fireEvent.keyDown(document, { key: 'Escape' })
    await fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    expect(emitted().cancel).toBeUndefined()
    finish(new Response(null, { status: 204 }))
    await waitFor(() => expect(emitted().deleted).toHaveLength(1))
  })
})
