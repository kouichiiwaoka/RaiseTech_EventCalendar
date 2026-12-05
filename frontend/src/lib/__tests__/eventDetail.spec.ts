import { describe, expect, it } from 'vitest'
import type { CalendarEvent, Repeat } from '../api'
import { formatEventWhen, formatRepeat } from '../eventDetail'

function ev(start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 1,
    originalStart: null,
    title: '予定',
    description: null,
    allDay: !start.includes('T'),
    start,
    end,
    categoryId: null,
    ...extra,
  }
}
const t = (date: string, time: string) => `${date}T${time}:00+09:00`

describe('formatEventWhen', () => {
  it.each([
    ['時刻付き（同じ日）', ev(t('2026-12-03', '10:00'), t('2026-12-03', '11:00')), '2026年12月3日（木） 10:00〜11:00'],
    ['先頭の0を付けない', ev(t('2026-12-03', '09:05'), t('2026-12-03', '09:30')), '2026年12月3日（木） 9:05〜9:30'],
    ['日をまたぐ', ev(t('2026-12-05', '22:00'), t('2026-12-06', '02:00')), '2026年12月5日（土） 22:00〜12月6日（日） 2:00'],
    ['0:00ちょうどに終わる', ev(t('2026-12-05', '23:00'), t('2026-12-06', '00:00')), '2026年12月5日（土） 23:00〜12月6日（日） 0:00'],
    ['年をまたぐ', ev(t('2026-12-31', '23:00'), t('2027-01-01', '01:00')), '2026年12月31日（木） 23:00〜2027年1月1日（金） 1:00'],
    ['終日（1日）', ev('2026-12-03', '2026-12-03'), '2026年12月3日（木） 終日'],
    ['終日（複数日）', ev('2026-12-01', '2026-12-02'), '2026年12月1日（火）〜12月2日（水） 終日'],
    ['終日（年をまたぐ）', ev('2026-12-31', '2027-01-02'), '2026年12月31日（木）〜2027年1月2日（土） 終日'],
    ['終日の繰り返しの回', ev('2027-03-01', '2027-03-01', { originalStart: '2027-03-01' }), '2027年3月1日（月） 終日'],
  ])('%s', (_, event, want) => {
    expect(formatEventWhen(event)).toBe(want)
  })
})

describe('formatRepeat', () => {
  const r = (repeat: Partial<Repeat>): Repeat => ({
    type: 'daily',
    weekdays: null,
    endType: 'none',
    until: null,
    count: null,
    ...repeat,
  })
  const start = t('2026-12-03', '10:00')
  const end = t('2026-12-03', '11:00')

  it('繰り返さない予定は null', () => {
    expect(formatRepeat(ev(start, end))).toBeNull()
    expect(formatRepeat(ev(start, end, { repeat: null }))).toBeNull()
  })

  it.each([
    ['毎日・終了なし', r({}), '毎日'],
    ['毎週・複数の曜日・回数', r({ type: 'weekly', weekdays: ['MO', 'WE'], endType: 'count', count: 10 }), '毎週 月曜日・水曜日（10回）'],
    ['毎週・1つの曜日', r({ type: 'weekly', weekdays: ['TH'], endType: 'count', count: 10 }), '毎週 木曜日（10回）'],
    ['毎月・終了日（同じ年）', r({ type: 'monthly', endType: 'until', until: '2026-12-31' }), '毎月（12月31日まで）'],
    ['毎年・終了日（違う年）', r({ type: 'yearly', endType: 'until', until: '2030-12-03' }), '毎年（2030年12月3日まで）'],
  ])('%s', (_, repeat, want) => {
    expect(formatRepeat(ev(start, end, { repeat }))).toBe(want)
  })

  it('「この予定のみ」で変更した回には「（この回のみ変更済み）」と添える', () => {
    expect(formatRepeat(ev(start, end, { repeat: r({}), modified: true }))).toBe('毎日（この回のみ変更済み）')
  })
})
