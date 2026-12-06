import { describe, expect, it } from 'vitest'
import type { TrashItem } from '../api'
import { isWholeRepeat, trashDatesLabel, trashKindLabel } from '../trash'

// ゴミ箱の行の文言（画面設計書 第9章 MDL-08）

const base: TrashItem = {
  id: 1,
  originalStart: null,
  title: '歯医者',
  description: null,
  allDay: false,
  start: '2026-12-03T10:00:00+09:00',
  end: '2026-12-03T11:00:00+09:00',
  categoryId: null,
  repeat: null,
  deletedAt: '2026-12-01T09:30:00+09:00',
  purgeOn: '2026-12-31',
}
const weekly = { type: 'weekly', weekdays: ['TH'], endType: 'none', until: null, count: null } as const

describe('trashKindLabel・isWholeRepeat', () => {
  it('単発は区別なし、繰り返し全体は（繰り返し）、回は（この回のみ）', () => {
    expect(trashKindLabel(base)).toBe('')
    expect(isWholeRepeat(base)).toBe(false)
    const whole = { ...base, repeat: { ...weekly, weekdays: ['TH'] } }
    expect(trashKindLabel(whole)).toBe('（繰り返し）')
    expect(isWholeRepeat(whole)).toBe(true)
    const occ = { ...whole, originalStart: '2026-12-03T10:00:00+09:00' }
    expect(trashKindLabel(occ)).toBe('（この回のみ）')
    expect(isWholeRepeat(occ)).toBe(false)
  })
})

describe('trashDatesLabel', () => {
  const today = { year: 2026, month: 12, day: 6 }
  it('今年の日付は年を付けない', () => {
    expect(trashDatesLabel(base, today)).toBe('12月1日に削除・12月31日に完全に削除')
  })
  it('年をまたぐときは、今年と違う日付だけ年を付ける', () => {
    const item = { ...base, deletedAt: '2026-12-20T23:00:00+09:00', purgeOn: '2027-01-19' }
    expect(trashDatesLabel(item, today)).toBe('12月20日に削除・2027年1月19日に完全に削除')
    expect(trashDatesLabel(item, { year: 2027, month: 1, day: 2 })).toBe('2026年12月20日に削除・1月19日に完全に削除')
  })
})
