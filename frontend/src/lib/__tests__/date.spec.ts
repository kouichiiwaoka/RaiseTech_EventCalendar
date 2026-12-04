import { afterEach, describe, expect, it } from 'vitest'
import {
  addMonths,
  formatPeriod,
  monthGridDates,
  shiftPeriod,
  todayInTokyo,
  minutesInTokyo,
  type CalendarDate,
} from '../date'

const d = (year: number, month: number, day: number): CalendarDate => ({ year, month, day })

describe('todayInTokyo', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    process.env.TZ = originalTz
  })

  it('日本時間の0時をまたぐ時刻は、日本時間の日付になる', () => {
    // UTC 2026-12-04 15:00 = 日本時間 2026-12-05 0:00
    expect(todayInTokyo(new Date('2026-12-04T15:00:00Z'))).toEqual(d(2026, 12, 5))
    expect(todayInTokyo(new Date('2026-12-04T14:59:59Z'))).toEqual(d(2026, 12, 4))
  })

  it('PCのタイムゾーンが日本以外でも、日本時間の日付になる', () => {
    process.env.TZ = 'America/Los_Angeles'
    expect(todayInTokyo(new Date('2026-12-04T15:00:00Z'))).toEqual(d(2026, 12, 5))
  })
})

describe('monthGridDates', () => {
  it('2026年12月は11月29日（日）から2027年1月2日（土）までの5週', () => {
    const weeks = monthGridDates(2026, 12)
    expect(weeks).toHaveLength(5)
    expect(weeks[0]?.[0]).toEqual(d(2026, 11, 29))
    expect(weeks[4]?.[6]).toEqual(d(2027, 1, 2))
  })

  it('1日が日曜で28日の月は4週（2026年2月）', () => {
    const weeks = monthGridDates(2026, 2)
    expect(weeks).toHaveLength(4)
    expect(weeks[0]?.[0]).toEqual(d(2026, 2, 1))
    expect(weeks[3]?.[6]).toEqual(d(2026, 2, 28))
  })

  it('6週になる月（2026年8月：1日が土曜で31日）', () => {
    const weeks = monthGridDates(2026, 8)
    expect(weeks).toHaveLength(6)
    expect(weeks[0]?.[0]).toEqual(d(2026, 7, 26))
    expect(weeks[5]?.[6]).toEqual(d(2026, 9, 5))
  })

  it('うるう年の2月は29日まで並ぶ（2028年2月）', () => {
    const days = monthGridDates(2028, 2).flat().filter((x) => x.month === 2)
    expect(days).toHaveLength(29)
  })

  it('各週は日曜から土曜の7日', () => {
    for (const week of monthGridDates(2026, 12)) {
      expect(week).toHaveLength(7)
    }
  })
})

describe('addMonths', () => {
  it('移動先の月に同じ日がない場合は末日にする', () => {
    expect(addMonths(d(2027, 1, 31), 1)).toEqual(d(2027, 2, 28))
    expect(addMonths(d(2028, 1, 31), 1)).toEqual(d(2028, 2, 29))
    expect(addMonths(d(2026, 3, 31), -1)).toEqual(d(2026, 2, 28))
  })

  it('年をまたいで移動する', () => {
    expect(addMonths(d(2026, 12, 5), 1)).toEqual(d(2027, 1, 5))
    expect(addMonths(d(2027, 1, 5), -1)).toEqual(d(2026, 12, 5))
  })
})

describe('shiftPeriod', () => {
  it('週は7日、日は1日ずつ移動する', () => {
    expect(shiftPeriod(d(2026, 12, 5), 'week', 1)).toEqual(d(2026, 12, 12))
    expect(shiftPeriod(d(2026, 12, 31), 'day', 1)).toEqual(d(2027, 1, 1))
    expect(shiftPeriod(d(2026, 3, 1), 'day', -1)).toEqual(d(2026, 2, 28))
  })
})

describe('formatPeriod', () => {
  it('月・週・日の表示', () => {
    expect(formatPeriod(d(2026, 12, 5), 'month')).toBe('2026年12月')
    expect(formatPeriod(d(2026, 12, 5), 'week')).toBe('2026年11月29日〜12月5日')
    expect(formatPeriod(d(2026, 12, 5), 'day')).toBe('2026年12月5日（土）')
  })

  it('年をまたぐ週は後ろの日付にも年を書く', () => {
    expect(formatPeriod(d(2027, 1, 1), 'week')).toBe('2026年12月27日〜2027年1月2日')
  })
})

describe('minutesInTokyo', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    process.env.TZ = originalTz
  })
  it('PCのタイムゾーンがUTCでも、日本時間の0時からの分を返す', () => {
    process.env.TZ = 'UTC'
    // UTC 15:30 = 日本時間 翌日 0:30
    expect(minutesInTokyo(new Date('2026-12-05T15:30:00Z'))).toBe(30)
    expect(todayInTokyo(new Date('2026-12-05T15:30:00Z'))).toEqual(d(2026, 12, 6))
    expect(minutesInTokyo(new Date('2026-12-05T14:59:00Z'))).toBe(1439)
  })
})
