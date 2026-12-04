import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../api'
import { displayColor } from '../categoryColor'
import { toIsoDate, visibleRange, type CalendarDate } from '../date'
import { allDayBars, eventSpan, monthCell, timedBlocks } from '../eventLayout'

const d = (year: number, month: number, day: number): CalendarDate => ({ year, month, day })

let nextId = 1
function ev(start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: nextId++,
    originalStart: null,
    title: `予定${nextId}`,
    description: null,
    allDay: !start.includes('T'),
    start,
    end,
    categoryId: null,
    ...extra,
  }
}
const t = (date: string, time: string) => `${date}T${time}:00+09:00`

describe('visibleRange（取得する期間）', () => {
  const range = (base: CalendarDate, view: 'month' | 'week' | 'day') => {
    const r = visibleRange(base, view)
    return [toIsoDate(r.start), toIsoDate(r.end)]
  }
  it('月表示は格子の初日から最終日まで（翌日を含めない）', () => {
    expect(range(d(2026, 12, 5), 'month')).toEqual(['2026-11-29', '2027-01-02'])
    // 6週ある月
    expect(range(d(2026, 8, 1), 'month')).toEqual(['2026-07-26', '2026-09-05'])
  })
  it('週表示は日曜〜土曜。年をまたぐ週も7日分', () => {
    expect(range(d(2026, 12, 31), 'week')).toEqual(['2026-12-27', '2027-01-02'])
  })
  it('日表示はその日だけ', () => {
    expect(range(d(2026, 12, 5), 'day')).toEqual(['2026-12-05', '2026-12-05'])
  })
})

describe('eventSpan', () => {
  it('終日予定の end は最終日を含む', () => {
    const one = eventSpan(ev('2026-12-03', '2026-12-03'))
    expect(one.firstDate).toEqual(d(2026, 12, 3))
    expect(one.lastDate).toEqual(d(2026, 12, 3))
    const trip = eventSpan(ev('2026-12-31', '2027-01-02'))
    expect(trip.lastDate).toEqual(d(2027, 1, 2))
  })
  it('日をまたぐ時刻付き予定は終了日の終了時刻まで', () => {
    const s = eventSpan(ev(t('2026-12-05', '22:00'), t('2026-12-06', '02:00')))
    expect(s.lastDate).toEqual(d(2026, 12, 6))
    expect([s.startMinute, s.endMinute]).toEqual([22 * 60, 120])
  })
  it('0:00ちょうどに終わる予定は前日の24:00までとし、終了日に描かない', () => {
    const s = eventSpan(ev(t('2026-12-05', '23:00'), t('2026-12-06', '00:00')))
    expect(s.lastDate).toEqual(d(2026, 12, 5))
    expect(s.endMinute).toBe(1440)
  })
})

describe('monthCell（月表示の1日分）', () => {
  it('帯（開始順）→時刻付き（開始順）で3件まで表示し、残りを件数で返す', () => {
    const timedLate = ev(t('2026-12-03', '15:00'), t('2026-12-03', '16:00'), { title: '15時' })
    const timedEarly = ev(t('2026-12-03', '09:00'), t('2026-12-03', '10:00'), { title: '9時' })
    const allDay = ev('2026-12-03', '2026-12-03', { title: '終日' })
    const trip = ev('2026-12-02', '2026-12-04', { title: '出張' })
    const timedMid = ev(t('2026-12-03', '12:00'), t('2026-12-03', '13:00'), { title: '12時' })
    const spans = [timedLate, timedEarly, allDay, trip, timedMid].map(eventSpan)
    const cell = monthCell(spans, d(2026, 12, 3))
    expect(cell.items.map((i) => i.span.event.title)).toEqual(['出張', '終日', '9時'])
    expect(cell.items.map((i) => i.kind)).toEqual(['band', 'band', 'timed'])
    expect(cell.items[0]!.continued).toBe(true)
    expect(cell.items[1]!.continued).toBe(false)
    expect(cell.items[2]!.time).toBe('9:00')
    expect(cell.hiddenCount).toBe(2)
  })
  it('開始日時が同じ帯はAPIの順を保つ', () => {
    const a = ev('2026-12-03', '2026-12-03', { title: 'A' })
    const b = ev('2026-12-03', '2026-12-04', { title: 'B' })
    const cell = monthCell([a, b].map(eventSpan), d(2026, 12, 3))
    expect(cell.items.map((i) => i.span.event.title)).toEqual(['A', 'B'])
  })
  it('日をまたぐ時刻付き予定は帯として両日に出し、2日目は「（続き）」', () => {
    const spans = [ev(t('2026-12-05', '22:00'), t('2026-12-06', '02:00'))].map(eventSpan)
    const first = monthCell(spans, d(2026, 12, 5)).items[0]!
    const second = monthCell(spans, d(2026, 12, 6)).items[0]!
    expect([first.kind, first.continued]).toEqual(['band', false])
    expect([second.kind, second.continued]).toEqual(['band', true])
    expect(monthCell(spans, d(2026, 12, 7)).items).toHaveLength(0)
  })
  it('0:00ちょうどに終わる予定は翌日に出ない', () => {
    const spans = [ev(t('2026-12-05', '23:00'), t('2026-12-06', '00:00'))].map(eventSpan)
    expect(monthCell(spans, d(2026, 12, 5)).items[0]!.kind).toBe('timed')
    expect(monthCell(spans, d(2026, 12, 6)).items).toHaveLength(0)
  })
  it('予定がちょうど3件なら「他N件」は出さない', () => {
    const spans = ['09:00', '10:00', '11:00']
      .map((h) => ev(t('2026-12-03', h), t('2026-12-03', '12:00')))
      .map(eventSpan)
    expect(monthCell(spans, d(2026, 12, 3)).hiddenCount).toBe(0)
  })
})

describe('allDayBars（週・日表示の終日欄）', () => {
  const week = Array.from({ length: 7 }, (_, i) => d(2026, 11, 29 + i)).map((x) =>
    x.day > 30 ? d(2026, 12, x.day - 30) : x,
  )
  it('週の外から続く帯は列を切り詰め「続き」とし、重なる帯は別の段に置く', () => {
    const spans = [
      ev('2026-11-27', '2026-11-30', { title: '前から' }),
      ev('2026-11-30', '2026-12-02', { title: '重なり' }),
      ev('2026-12-04', '2026-12-08', { title: '後ろへ' }),
      ev(t('2026-12-01', '10:00'), t('2026-12-01', '11:00'), { title: '時刻付き' }),
    ].map(eventSpan)
    const { bars, laneCount } = allDayBars(spans, week)
    const byTitle = Object.fromEntries(bars.map((b) => [b.span.event.title, b]))
    expect(Object.keys(byTitle)).toEqual(['前から', '重なり', '後ろへ'])
    expect(byTitle['前から']).toMatchObject({ column: 0, columnSpan: 2, lane: 0, continued: true })
    expect(byTitle['重なり']).toMatchObject({ column: 1, columnSpan: 3, lane: 1, continued: false })
    expect(byTitle['後ろへ']).toMatchObject({ column: 5, columnSpan: 2, lane: 0 })
    expect(laneCount).toBe(2)
  })
})

describe('timedBlocks（時間軸の枠）', () => {
  it('日をまたぐ予定は日ごとに分ける', () => {
    const spans = [ev(t('2026-12-05', '22:00'), t('2026-12-06', '02:00'))].map(eventSpan)
    const day1 = timedBlocks(spans, d(2026, 12, 5))
    const day2 = timedBlocks(spans, d(2026, 12, 6))
    expect([day1[0]!.startMinute, day1[0]!.endMinute]).toEqual([1320, 1440])
    expect([day2[0]!.startMinute, day2[0]!.endMinute]).toEqual([0, 120])
    expect(day1[0]!.span.key).toBe(day2[0]!.span.key)
  })
  it('48時間を超える予定の中の日は0:00〜24:00', () => {
    const spans = [ev(t('2026-12-05', '10:00'), t('2026-12-07', '09:00'))].map(eventSpan)
    const mid = timedBlocks(spans, d(2026, 12, 6))[0]!
    expect([mid.startMinute, mid.endMinute]).toEqual([0, 1440])
  })
  it('重なる予定は列幅を等分し、重ならない予定は全幅に戻る', () => {
    const spans = [
      ev(t('2026-12-03', '09:00'), t('2026-12-03', '11:00'), { title: 'A' }),
      ev(t('2026-12-03', '10:00'), t('2026-12-03', '12:00'), { title: 'B' }),
      ev(t('2026-12-03', '10:30'), t('2026-12-03', '11:30'), { title: 'C' }),
      ev(t('2026-12-03', '12:00'), t('2026-12-03', '13:00'), { title: 'D' }),
    ].map(eventSpan)
    const blocks = Object.fromEntries(
      timedBlocks(spans, d(2026, 12, 3)).map((b) => [b.span.event.title, [b.column, b.columnCount]]),
    )
    expect(blocks).toEqual({ A: [0, 3], B: [1, 3], C: [2, 3], D: [0, 1] })
  })
  it('前の予定が終わった列は、同じまとまりの中で再利用する', () => {
    const spans = [
      ev(t('2026-12-03', '09:00'), t('2026-12-03', '12:00'), { title: '長い' }),
      ev(t('2026-12-03', '09:00'), t('2026-12-03', '10:00'), { title: '前' }),
      ev(t('2026-12-03', '10:00'), t('2026-12-03', '11:00'), { title: '後' }),
    ].map(eventSpan)
    const blocks = Object.fromEntries(
      timedBlocks(spans, d(2026, 12, 3)).map((b) => [b.span.event.title, [b.column, b.columnCount]]),
    )
    expect(blocks).toEqual({ 長い: [0, 2], 前: [1, 2], 後: [1, 2] })
  })
  it('終日予定は時間軸に出さない', () => {
    expect(timedBlocks([eventSpan(ev('2026-12-03', '2026-12-03'))], d(2026, 12, 3))).toEqual([])
  })
})

describe('displayColor', () => {
  it('色名を表示色にし、未設定・未知の色は灰色にする', () => {
    expect(displayColor('blue')).toBe('#1565C0')
    expect(displayColor(null)).toBe('#616161')
    expect(displayColor('gold')).toBe('#616161')
  })
})

describe('レビューで追加した境界', () => {
  it('4週の月（2026年2月）の取得期間', () => {
    const r = visibleRange(d(2026, 2, 10), 'month')
    expect([toIsoDate(r.start), toIsoDate(r.end)]).toEqual(['2026-02-01', '2026-02-28'])
  })
  it('0:00開始〜翌0:00終了は1日分の時刻付き予定（月表示では帯にしない）', () => {
    const spans = [ev(t('2026-12-03', '00:00'), t('2026-12-04', '00:00'))].map(eventSpan)
    expect(timedBlocks(spans, d(2026, 12, 3)).map((b) => [b.startMinute, b.endMinute])).toEqual([[0, 1440]])
    expect(monthCell(spans, d(2026, 12, 3)).items[0]!.kind).toBe('timed')
    expect(monthCell(spans, d(2026, 12, 4)).items).toHaveLength(0)
  })
  it('同じ日に始まる終日予定と日をまたぐ時刻付き予定は終日が先、前日から続く帯はさらに前', () => {
    const spans = [
      ev(t('2026-12-03', '22:00'), t('2026-12-04', '01:00'), { title: '夜' }),
      ev('2026-12-03', '2026-12-03', { title: '終日' }),
      ev(t('2026-12-02', '20:00'), t('2026-12-03', '08:00'), { title: '前日から' }),
    ].map(eventSpan)
    const items = monthCell(spans, d(2026, 12, 3)).items
    expect(items.map((i) => [i.span.event.title, i.continued])).toEqual([
      ['前日から', true],
      ['終日', false],
      ['夜', false],
    ])
  })
  it('同じIDの繰り返しの各回は別のキーになる', () => {
    const a = eventSpan(ev(t('2026-12-03', '09:00'), t('2026-12-03', '10:00'), { id: 99, originalStart: t('2026-12-03', '09:00') }))
    const b = eventSpan(ev(t('2026-12-03', '15:00'), t('2026-12-03', '16:00'), { id: 99, originalStart: t('2026-12-03', '15:00') }))
    expect(a.key).not.toBe(b.key)
  })
  it('終日欄：時刻付きの複数日予定は出さず、隣り合う帯は同じ段を使い、日表示では1列に切り取る', () => {
    const spans = [
      ev('2026-12-01', '2026-12-02', { title: 'A' }),
      ev('2026-12-03', '2026-12-04', { title: 'B' }),
      ev(t('2026-12-01', '10:00'), t('2026-12-03', '10:00'), { title: '時刻付き' }),
    ].map(eventSpan)
    const week = [29, 30, 1, 2, 3, 4, 5].map((n) => (n > 5 ? d(2026, 11, n) : d(2026, 12, n)))
    const { bars, laneCount } = allDayBars(spans, week)
    expect(bars.map((b) => [b.span.event.title, b.lane])).toEqual([['A', 0], ['B', 0]])
    expect(laneCount).toBe(1)
    const day = allDayBars(spans, [d(2026, 12, 2)])
    expect(day.bars.map((b) => [b.span.event.title, b.column, b.columnSpan, b.continued])).toEqual([['A', 0, 1, true]])
  })
  it('時間軸：開始が同じなら長い方が左、連なる重なり（10-12, 11-13, 12-14）は2列で先頭と末尾が同じ列', () => {
    const spans = [
      ev(t('2026-12-03', '10:00'), t('2026-12-03', '11:00'), { title: '短' }),
      ev(t('2026-12-03', '10:00'), t('2026-12-03', '12:00'), { title: 'A' }),
    ].map(eventSpan)
    expect(timedBlocks(spans, d(2026, 12, 3)).map((b) => [b.span.event.title, b.column])).toEqual([['A', 0], ['短', 1]])
    const chain = [
      ev(t('2026-12-03', '10:00'), t('2026-12-03', '12:00'), { title: 'A' }),
      ev(t('2026-12-03', '11:00'), t('2026-12-03', '13:00'), { title: 'B' }),
      ev(t('2026-12-03', '12:00'), t('2026-12-03', '14:00'), { title: 'C' }),
    ].map(eventSpan)
    expect(timedBlocks(chain, d(2026, 12, 3)).map((b) => [b.span.event.title, b.column, b.columnCount])).toEqual([
      ['A', 0, 2],
      ['B', 1, 2],
      ['C', 0, 2],
    ])
  })
})
