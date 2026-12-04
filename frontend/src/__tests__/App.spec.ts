import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/vue'
import App from '../App.vue'

afterEach(cleanup)

// 日本時間 2026-12-05（土）10:00
const now = () => new Date('2026-12-05T01:00:00Z')

function renderApp() {
  return render(App, { props: { now } })
}

const heading = () => screen.getByRole('heading', { level: 1 }).textContent

describe('カレンダー画面の土台', () => {
  it('起動時は今日を含む月の月表示で、今日を強調する', () => {
    const { container } = renderApp()
    expect(heading()).toBe('2026年12月')
    expect(screen.getByRole('button', { name: '月' }).getAttribute('aria-pressed')).toBe('true')
    const today = container.querySelector('[aria-current="date"]')
    expect(today?.textContent?.trim()).toBe('5')
    expect(container.querySelectorAll('[aria-current="date"]')).toHaveLength(1)
  })

  it('月表示の格子は日曜始まりで、前後の月の日付を薄く表示する', () => {
    const { container } = renderApp()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['日', '月', '火', '水', '木', '金', '土'])
    expect(container.querySelectorAll('tbody tr')).toHaveLength(5)
    expect(container.querySelector('[data-date="2026-11-29"]')?.classList).toContain('outside')
    expect(container.querySelector('[data-date="2026-12-1"]')?.classList).not.toContain('outside')
    expect(container.querySelector('[data-date="2027-1-2"]')?.classList).toContain('outside')
  })

  it('「>」「<」で月を移動する', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    expect(heading()).toBe('2027年1月')
    await fireEvent.click(screen.getByRole('button', { name: '前の期間' }))
    await fireEvent.click(screen.getByRole('button', { name: '前の期間' }))
    expect(heading()).toBe('2026年11月')
  })

  it('週・日に切り替えると期間の表示が変わり、表示領域は準備中になる', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    expect(heading()).toBe('2026年11月29日〜12月5日')
    expect(screen.getByRole('button', { name: '週' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('準備中')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()

    await fireEvent.click(screen.getByRole('button', { name: '日' }))
    expect(heading()).toBe('2026年12月5日（土）')
  })

  it('週表示で4回「>」を押すと年をまたぐ週になる', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    for (let i = 0; i < 4; i++) {
      await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    }
    expect(heading()).toBe('2026年12月27日〜2027年1月2日')
  })

  it('「今日」は表示の種類を変えずに今日を含む期間へ戻る', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '週' }))
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await fireEvent.click(screen.getByRole('button', { name: '今日' }))
    expect(heading()).toBe('2026年11月29日〜12月5日')
    expect(screen.getByRole('button', { name: '週' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('月表示で「今日」を押すと今日の月に戻る', async () => {
    renderApp()
    await fireEvent.click(screen.getByRole('button', { name: '次の期間' }))
    await fireEvent.click(screen.getByRole('button', { name: '今日' }))
    expect(heading()).toBe('2026年12月')
  })
})
