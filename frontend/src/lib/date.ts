// カレンダーの日付計算。日付は日本時間（Asia/Tokyo）の暦日として、時刻を持たない値で扱う。
// PCのタイムゾーンに左右されないよう、計算はUTCの暦で行う。

export type CalendarDate = { year: number; month: number; day: number } // month は 1〜12

export type ViewType = 'month' | 'week' | 'day'

const TIME_ZONE = 'Asia/Tokyo'
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const

const tokyoFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
})

/** 指定した時点の、日本時間での日付を返す。 */
export function todayInTokyo(now: Date): CalendarDate {
  const parts = tokyoFormatter.formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day') }
}

function toUtc(d: CalendarDate): Date {
  return new Date(Date.UTC(d.year, d.month - 1, d.day))
}

function fromUtc(t: Date): CalendarDate {
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** 曜日（0=日曜〜6=土曜） */
export function dayOfWeek(d: CalendarDate): number {
  return toUtc(d).getUTCDay()
}

export function weekdayLabel(index: number): string {
  return WEEKDAYS[index] ?? ''
}

export function addDays(d: CalendarDate, days: number): CalendarDate {
  const t = toUtc(d)
  t.setUTCDate(t.getUTCDate() + days)
  return fromUtc(t)
}

/** 月を移動する。移動先の月に同じ日がない場合は、その月の末日にする。 */
export function addMonths(d: CalendarDate, months: number): CalendarDate {
  const index = d.year * 12 + (d.month - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  return { year, month, day: Math.min(d.day, daysInMonth(year, month)) }
}

export function isSameDate(a: CalendarDate, b: CalendarDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day
}

/** 日曜始まりの週の初日 */
export function startOfWeek(d: CalendarDate): CalendarDate {
  return addDays(d, -dayOfWeek(d))
}

/** 月表示の格子に並べる日付。表示月の1日を含む週から、末日を含む週まで（4〜6週）。 */
export function monthGridDates(year: number, month: number): CalendarDate[][] {
  const first = startOfWeek({ year, month, day: 1 })
  const last = { year, month, day: daysInMonth(year, month) }
  const end = addDays(startOfWeek(last), 6)
  const weeks: CalendarDate[][] = []
  let cursor = first
  while (toUtc(cursor) <= toUtc(end)) {
    const week: CalendarDate[] = []
    for (let i = 0; i < 7; i++) {
      week.push(cursor)
      cursor = addDays(cursor, 1)
    }
    weeks.push(week)
  }
  return weeks
}

/** 前・次の期間へ移動する。月表示は1か月、週表示は1週間、日表示は1日。 */
export function shiftPeriod(base: CalendarDate, view: ViewType, step: number): CalendarDate {
  switch (view) {
    case 'month':
      return addMonths(base, step)
    case 'week':
      return addDays(base, step * 7)
    case 'day':
      return addDays(base, step)
  }
}

function formatFull(d: CalendarDate): string {
  return `${d.year}年${d.month}月${d.day}日`
}

/** ヘッダーに表示する期間の文言 */
export function formatPeriod(base: CalendarDate, view: ViewType): string {
  switch (view) {
    case 'month':
      return `${base.year}年${base.month}月`
    case 'week': {
      const start = startOfWeek(base)
      const end = addDays(start, 6)
      const endText =
        end.year !== start.year ? formatFull(end) : `${end.month}月${end.day}日`
      return `${formatFull(start)}〜${endText}`
    }
    case 'day':
      return `${formatFull(base)}（${weekdayLabel(dayOfWeek(base))}）`
  }
}

/** "YYYY-MM-DD"（APIの日付）を暦日にする */
export function parseIsoDate(s: string): CalendarDate {
  return { year: Number(s.slice(0, 4)), month: Number(s.slice(5, 7)), day: Number(s.slice(8, 10)) }
}

/** 暦日を "YYYY-MM-DD" にする */
export function toIsoDate(d: CalendarDate): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.year, 4)}-${p(d.month)}-${p(d.day)}`
}

/** b - a の日数 */
export function diffDays(a: CalendarDate, b: CalendarDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000)
}

/** 表示中の期間の初日と最終日（両端を含む）。月表示は前後の月を含む格子全体 */
export function visibleRange(base: CalendarDate, view: ViewType): { start: CalendarDate; end: CalendarDate } {
  switch (view) {
    case 'month': {
      const weeks = monthGridDates(base.year, base.month)
      return { start: weeks[0]![0]!, end: weeks[weeks.length - 1]![6]! }
    }
    case 'week': {
      const start = startOfWeek(base)
      return { start, end: addDays(start, 6) }
    }
    case 'day':
      return { start: base, end: base }
  }
}

/** 指定した時点の、日本時間での0時からの経過分 */
export function minutesInTokyo(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return get('hour') * 60 + get('minute')
}
