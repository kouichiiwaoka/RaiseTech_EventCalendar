import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue'
import CategoryManager from '../CategoryManager.vue'
import type { Category } from '../../lib/api'

// カテゴリ管理（画面設計書 第8章 MDL-06）

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const work: Category = { id: 1, name: '仕事', color: 'red' }
const study: Category = { id: 3, name: '学習', color: 'blue' }

type Call = { url: string; method: string; body: unknown }
let calls: Call[]
function stubFetch(handler: (call: Call) => Response | Promise<Response>) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = { url: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null }
      calls.push(call)
      return handler(call)
    }),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const newName = () => screen.getByLabelText('名前') as HTMLInputElement
const checkedNewColor = () => (document.querySelector('input[name="cm-new-color"]:checked') as HTMLInputElement).value
const addButton = () => screen.getByRole('button', { name: /^追加/ }) as HTMLButtonElement

describe('CategoryManager', () => {
  it('カテゴリが無ければ「カテゴリはまだありません」と表示し、初期色は赤', () => {
    stubFetch(() => json([]))
    render(CategoryManager, { props: { categories: [] } })
    expect(screen.getByText('カテゴリはまだありません')).toBeTruthy()
    expect(checkedNewColor()).toBe('red')
  })

  it('作成順に一覧し、色の候補に色の名前のラベルとツールチップを付ける', () => {
    stubFetch(() => json([]))
    render(CategoryManager, { props: { categories: [work, study] } })
    expect(screen.getAllByRole('listitem').map((li) => li.querySelector('.name')?.textContent)).toEqual(['仕事', '学習'])
    const red = screen.getByRole('radio', { name: '赤' })
    expect(red.closest('label')?.getAttribute('title')).toBe('赤')
    expect(screen.getByRole('radio', { name: 'ピンク' })).toBeTruthy()
    // 使用中の red・blue を除いた先頭
    expect(checkedNewColor()).toBe('orange')
  })

  it('追加に成功したら added を通知し、名前を空にして次の未使用の色を選ぶ', async () => {
    stubFetch((c) => json({ id: 4, ...(c.body as object) }, 201))
    const { emitted } = render(CategoryManager, { props: { categories: [work, study] } })
    await fireEvent.update(newName(), '趣味')
    await fireEvent.click(addButton())
    await waitFor(() => expect(emitted().added).toEqual([[{ id: 4, name: '趣味', color: 'orange' }]]))
    expect(calls).toEqual([{ url: '/api/categories', method: 'POST', body: { name: '趣味', color: 'orange' } }])
    expect(newName().value).toBe('')
    expect(checkedNewColor()).toBe('green')
  })

  it('入力の誤り（400）は欄の下に理由を出し、入力を残す', async () => {
    stubFetch(() =>
      json({ error: { code: 'validation_error', message: 'x', fields: { name: 'カテゴリ名は30文字以内で入力してください。' } } }, 400),
    )
    render(CategoryManager, { props: { categories: [] } })
    await fireEvent.update(newName(), 'あ'.repeat(31))
    await fireEvent.click(addButton())
    expect(await screen.findByText('カテゴリ名は30文字以内で入力してください。')).toBeTruthy()
    expect(newName().value).toBe('あ'.repeat(31))
    expect(newName().getAttribute('aria-invalid')).toBe('true')
  })

  it('同じ名前（409）は理由を表示する', async () => {
    stubFetch(() => json({ error: { code: 'duplicate_name', message: 'x', fields: { name: '同じ名前のカテゴリがあります。' } } }, 409))
    render(CategoryManager, { props: { categories: [{ id: 1, name: 'Work', color: 'red' }] } })
    await fireEvent.update(newName(), 'ｗｏｒｋ')
    await fireEvent.click(addButton())
    expect(await screen.findByText('同じ名前のカテゴリがあります。')).toBeTruthy()
  })

  it('保存に失敗したら入力を残して失敗を表示し、もう一度押すと送り直す', async () => {
    let fail = true
    stubFetch((c) => {
      if (fail) throw new TypeError('network')
      return json({ id: 4, ...(c.body as object) }, 201)
    })
    const { emitted } = render(CategoryManager, { props: { categories: [] } })
    await fireEvent.update(newName(), '趣味')
    await fireEvent.click(screen.getByRole('radio', { name: '紫' }))
    await fireEvent.click(addButton())
    expect(await screen.findByText('保存できませんでした。')).toBeTruthy()
    expect(newName().value).toBe('趣味')
    expect(checkedNewColor()).toBe('purple')
    fail = false
    await fireEvent.click(addButton())
    await waitFor(() => expect(emitted().added).toHaveLength(1))
    expect(calls.map((c) => c.body)).toEqual([{ name: '趣味', color: 'purple' }, { name: '趣味', color: 'purple' }])
  })

  it('送信中は追加を押せず、Esc・閉じるを受けない', async () => {
    let finish: (r: Response) => void = () => {}
    stubFetch(() => new Promise<Response>((r) => (finish = r)))
    const { emitted } = render(CategoryManager, { props: { categories: [] } })
    await fireEvent.update(newName(), '趣味')
    await fireEvent.click(addButton())
    expect(addButton().disabled).toBe(true)
    await fireEvent.click(addButton())
    await fireEvent.keyDown(document, { key: 'Escape' })
    await fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    expect(emitted().close).toBeUndefined()
    expect(calls).toHaveLength(1)
    finish(json({ id: 4, name: '趣味', color: 'red' }, 201))
    await waitFor(() => expect(addButton().disabled).toBe(false))
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(emitted().close).toHaveLength(1)
  })

  it('編集：名前と色を変えて保存すると両方を送り、updated を通知して表示に戻る', async () => {
    stubFetch((c) => json({ id: 1, ...(c.body as object) }))
    const { emitted } = render(CategoryManager, { props: { categories: [work, study] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を編集' }))
    const row = within(screen.getByTestId('category-1'))
    await fireEvent.update(row.getByLabelText('名前'), '本業')
    await fireEvent.click(row.getByRole('radio', { name: '緑' }))
    await fireEvent.click(row.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(emitted().updated).toEqual([[{ id: 1, name: '本業', color: 'green' }]]))
    expect(calls).toEqual([{ url: '/api/categories/1', method: 'PUT', body: { name: '本業', color: 'green' } }])
    expect(row.queryByRole('button', { name: '保存' })).toBeNull()
  })

  it('編集のキャンセルは送らずに元の表示に戻る', async () => {
    stubFetch(() => json({}))
    render(CategoryManager, { props: { categories: [work] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を編集' }))
    const row = within(screen.getByTestId('category-1'))
    await fireEvent.update(row.getByLabelText('名前'), '本業')
    await fireEvent.click(row.getByRole('button', { name: 'キャンセル' }))
    expect(calls).toHaveLength(0)
    expect(row.getByText('仕事')).toBeTruthy()
  })

  it('編集の同名（409）・失敗は行の下に理由を出して入力を残す', async () => {
    let res: () => Response = () => json({ error: { code: 'duplicate_name', message: 'x', fields: { name: '同じ名前のカテゴリがあります。' } } }, 409)
    stubFetch(() => res())
    render(CategoryManager, { props: { categories: [work, study] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を編集' }))
    const row = within(screen.getByTestId('category-1'))
    await fireEvent.update(row.getByLabelText('名前'), '学習')
    await fireEvent.click(row.getByRole('button', { name: '保存' }))
    expect(await row.findByText('同じ名前のカテゴリがあります。')).toBeTruthy()
    expect((row.getByLabelText('名前') as HTMLInputElement).value).toBe('学習')
    res = () => json({ error: { code: 'internal_error', message: 'x' } }, 500)
    await fireEvent.click(row.getByRole('button', { name: '保存' }))
    expect(await row.findByText('保存できませんでした。')).toBeTruthy()
    expect((row.getByLabelText('名前') as HTMLInputElement).value).toBe('学習')
  })

  it('編集の対象が既に無い（404）ときは理由を出して missing を通知する', async () => {
    stubFetch(() => json({ error: { code: 'not_found', message: 'x' } }, 404))
    const { emitted } = render(CategoryManager, { props: { categories: [work] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を編集' }))
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('このカテゴリは削除されています。')).toBeTruthy()
    await waitFor(() => expect(emitted().missing).toHaveLength(1))
    expect(document.activeElement).toBe(newName())
  })

  it('編集中のカテゴリが定期更新で無くなったら、編集を終えて知らせ、入力位置を追加欄の名前へ移す', async () => {
    stubFetch(() => json({}))
    const { rerender } = render(CategoryManager, { props: { categories: [work, study] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を編集' }))
    await rerender({ categories: [study] })
    expect(await screen.findByText('このカテゴリは削除されています。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(newName()))
  })

  it('編集中の行は、定期更新で一覧が変わっても入力を残す', async () => {
    stubFetch(() => json({}))
    const { rerender } = render(CategoryManager, { props: { categories: [work] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を編集' }))
    const row = within(screen.getByTestId('category-1'))
    await fireEvent.update(row.getByLabelText('名前'), '本業')
    await rerender({ categories: [{ ...work, color: 'teal' }, study] })
    expect((within(screen.getByTestId('category-1')).getByLabelText('名前') as HTMLInputElement).value).toBe('本業')
  })

  it('追加の送信中は、編集・削除を押せない', async () => {
    stubFetch(() => new Promise<Response>(() => {}))
    render(CategoryManager, { props: { categories: [work] } })
    await fireEvent.update(newName(), '趣味')
    await fireEvent.click(addButton())
    expect((screen.getByRole('button', { name: '仕事を編集' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '仕事を削除' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('定期更新で一覧が変わっても、入力中の値は変えない', async () => {
    stubFetch(() => json({}))
    const { rerender } = render(CategoryManager, { props: { categories: [work] } })
    await fireEvent.update(newName(), '入力中')
    await fireEvent.click(screen.getByRole('radio', { name: '藍' }))
    await rerender({ categories: [work, study, { id: 5, name: '外から', color: 'indigo' }] })
    expect(screen.getByText('外から')).toBeTruthy()
    expect(newName().value).toBe('入力中')
    expect(checkedNewColor()).toBe('indigo')
  })

  it('削除確認（MDL-07）が上にあるときの Esc は削除確認だけを閉じ、削除の後は deleted を通知する', async () => {
    stubFetch((c) => (c.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ eventCount: 3 })))
    const { emitted } = render(CategoryManager, { props: { categories: [work] } })
    await fireEvent.click(screen.getByRole('button', { name: '仕事を削除' }))
    await screen.findByText(/予定3件/)
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText(/予定3件/)).toBeNull()
    expect(emitted().close).toBeUndefined()
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('仕事を削除'))

    await fireEvent.click(screen.getByRole('button', { name: '仕事を削除' }))
    await screen.findByText(/予定3件/)
    await fireEvent.click(screen.getByRole('button', { name: '削除' }))
    await waitFor(() => expect(emitted().deleted).toEqual([[1]]))
    await waitFor(() => expect(document.activeElement).toBe(newName()))
  })
})
