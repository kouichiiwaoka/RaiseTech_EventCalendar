// 予定をカレンダーのどこに描くかを計算する（画面設計書 第4.2節・第4.3節）。
// APIは時刻付き予定を日本時間（+09:00）で返すため、日付と時刻は文字列から取り出す。
// - 時刻付き予定の end は含まない。0:00ちょうどに終わる予定は、前日の24:00までとして扱い、終了日には描かない。
// - 終日予定の end は最終日を含む（1日だけの予定は start と end が同じ日付）。

import type { CalendarEvent } from './api'
import { addDays, diffDays, isSameDate, parseIsoDate, type CalendarDate } from './date'

const DAY_MINUTES = 24 * 60

/** 予定の暦日上の範囲。endMinute は最終日の終了時刻（0〜1440） */
export type EventSpan = {
  event: CalendarEvent
  key: string
  firstDate: CalendarDate
  lastDate: CalendarDate
  startMinute: number
  endMinute: number
}

/** 同じ予定（繰り返しの各回を区別する）を表すキー */
export function eventKey(ev: CalendarEvent): string {
  return `${ev.id}|${ev.originalStart ?? ''}`
}

function minuteOf(dateTime: string): number {
  return Number(dateTime.slice(11, 13)) * 60 + Number(dateTime.slice(14, 16))
}

export function eventSpan(ev: CalendarEvent): EventSpan {
  const key = eventKey(ev)
  if (ev.allDay) {
    return {
      event: ev,
      key,
      firstDate: parseIsoDate(ev.start),
      lastDate: parseIsoDate(ev.end),
      startMinute: 0,
      endMinute: DAY_MINUTES,
    }
  }
  const firstDate = parseIsoDate(ev.start)
  let lastDate = parseIsoDate(ev.end)
  let endMinute = minuteOf(ev.end)
  if (endMinute === 0 && diffDays(firstDate, lastDate) > 0) {
    lastDate = addDays(lastDate, -1)
    endMinute = DAY_MINUTES
  }
  return { event: ev, key, firstDate, lastDate, startMinute: minuteOf(ev.start), endMinute }
}

function covers(span: EventSpan, date: CalendarDate): boolean {
  return diffDays(span.firstDate, date) >= 0 && diffDays(date, span.lastDate) >= 0
}

function isMultiDay(span: EventSpan): boolean {
  return !isSameDate(span.firstDate, span.lastDate)
}

/** "HH:MM"（先頭の0なし。9:00、15:00） */
export function formatMinute(minute: number): string {
  return `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`
}

// ---- 月表示 ----

export type MonthItem = {
  span: EventSpan
  /** 帯（終日・複数日にまたがる予定）か、時刻付き予定か */
  kind: 'band' | 'timed'
  /** 初日以外の日（タイトルの前に「（続き）」を付ける） */
  continued: boolean
  /** 時刻付き予定の開始時刻 */
  time: string
}

export type MonthCell = { items: MonthItem[]; hiddenCount: number }

export const MONTH_CELL_LIMIT = 3

/** 1日分の表示。帯（開始日時の早い順）→時刻付き（開始時刻順）の順に並べ、3件を超えた分は件数だけ返す。 */
export function monthCell(spans: EventSpan[], date: CalendarDate): MonthCell {
  const onDay = spans.filter((s) => covers(s, date))
  const bands = onDay
    .filter((s) => s.event.allDay || isMultiDay(s))
    .sort((a, b) => compareStart(a.event, b.event))
  const timed = onDay
    .filter((s) => !s.event.allDay && !isMultiDay(s))
    .sort((a, b) => compareStart(a.event, b.event))
  const items: MonthItem[] = [
    ...bands.map((span) => ({
      span,
      kind: 'band' as const,
      continued: !isSameDate(span.firstDate, date),
      time: '',
    })),
    ...timed.map((span) => ({
      span,
      kind: 'timed' as const,
      continued: false,
      time: formatMinute(span.startMinute),
    })),
  ]
  return {
    items: items.slice(0, MONTH_CELL_LIMIT),
    hiddenCount: Math.max(0, items.length - MONTH_CELL_LIMIT),
  }
}

/** 開始日時の比較。終日予定はその日の0:00として扱う（"2026-12-03" < "2026-12-03T00:00..."）。同じなら元の順を保つ（sortは安定） */
function compareStart(a: CalendarEvent, b: CalendarEvent): number {
  return a.start < b.start ? -1 : a.start > b.start ? 1 : 0
}

// ---- 週・日表示：終日欄 ----

export type AllDayBar = {
  span: EventSpan
  /** 表示中の日の列番号（0始まり）と、またぐ列数 */
  column: number
  columnSpan: number
  /** 重なる帯を縦に分ける段（0始まり） */
  lane: number
  /** 表示の初日より前から続いている */
  continued: boolean
}

export function allDayBars(spans: EventSpan[], days: CalendarDate[]): { bars: AllDayBar[]; laneCount: number } {
  const first = days[0]!
  const last = days[days.length - 1]!
  const targets = spans
    .filter((s) => s.event.allDay)
    .filter((s) => diffDays(s.firstDate, last) >= 0 && diffDays(first, s.lastDate) >= 0)
    .sort((a, b) => compareStart(a.event, b.event))
  const laneEnds: number[] = [] // 各段で最後に使った列
  const bars: AllDayBar[] = []
  for (const span of targets) {
    const column = Math.max(0, diffDays(first, span.firstDate))
    const lastColumn = Math.min(days.length - 1, diffDays(first, span.lastDate))
    let lane = laneEnds.findIndex((end) => end < column)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(lastColumn)
    } else {
      laneEnds[lane] = lastColumn
    }
    bars.push({
      span,
      column,
      columnSpan: lastColumn - column + 1,
      lane,
      continued: diffDays(first, span.firstDate) < 0,
    })
  }
  return { bars, laneCount: laneEnds.length }
}

// ---- 週・日表示：時間軸 ----

export type TimedBlock = {
  span: EventSpan
  /** その日の中での開始・終了（0:00からの分） */
  startMinute: number
  endMinute: number
  /** 重なる予定を横に並べるときの列番号と列数 */
  column: number
  columnCount: number
}

/** 1日分の時刻付き予定の枠。日をまたぐ予定はその日の部分だけを切り出す。 */
export function timedBlocks(spans: EventSpan[], date: CalendarDate): TimedBlock[] {
  const pieces = spans
    .filter((s) => !s.event.allDay && covers(s, date))
    .map((span) => ({
      span,
      startMinute: isSameDate(span.firstDate, date) ? span.startMinute : 0,
      endMinute: isSameDate(span.lastDate, date) ? span.endMinute : DAY_MINUTES,
    }))
    .filter((p) => p.endMinute > p.startMinute)
    .sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute)

  const result: TimedBlock[] = []
  // 時間が連なって重なる予定のまとまりごとに、空いている列へ入れていく
  let group: TimedBlock[] = []
  let columnEnds: number[] = []
  let groupEnd = -1
  const flush = () => {
    for (const b of group) b.columnCount = columnEnds.length
    result.push(...group)
    group = []
    columnEnds = []
  }
  for (const p of pieces) {
    if (p.startMinute >= groupEnd) flush()
    let column = columnEnds.findIndex((end) => end <= p.startMinute)
    if (column === -1) {
      column = columnEnds.length
      columnEnds.push(p.endMinute)
    } else {
      columnEnds[column] = p.endMinute
    }
    group.push({ ...p, column, columnCount: 0 })
    groupEnd = Math.max(groupEnd, p.endMinute)
  }
  flush()
  return result
}
