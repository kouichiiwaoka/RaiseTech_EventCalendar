// 予定詳細（画面設計書 第5章 MDL-01）に表示する文言を作る。
// APIは時刻付き予定を日本時間（+09:00）で返すため、日付と時刻は文字列から取り出す。

import type { CalendarEvent, Repeat } from './api'
import { dayOfWeek, isSameDate, parseIsoDate, weekdayLabel, type CalendarDate } from './date'

function dateWithWeekday(d: CalendarDate, withYear: boolean): string {
  const year = withYear ? `${d.year}年` : ''
  return `${year}${d.month}月${d.day}日（${weekdayLabel(dayOfWeek(d))}）`
}

/** "HH:MM" から先頭の0を除いた時刻（9:00、15:00） */
function timeOf(dateTime: string): string {
  return `${Number(dateTime.slice(11, 13))}:${dateTime.slice(14, 16)}`
}

/**
 * 日時の表示。
 * - 時刻付き：「2026年12月3日（木） 10:00〜11:00」、日をまたぐ場合は「2026年12月5日（土） 22:00〜12月6日（日） 2:00」
 * - 終日：「2026年12月3日（木） 終日」、複数日は「2026年12月1日（火）〜12月2日（水） 終日」
 * 終わりの日付は、開始と年が違う場合だけ年を付ける。0:00ちょうどに終わる予定は終了日の「0:00」とする。
 */
export function formatEventWhen(ev: CalendarEvent): string {
  const first = parseIsoDate(ev.start)
  const last = parseIsoDate(ev.end)
  const startText = dateWithWeekday(first, true)
  const sameDay = isSameDate(first, last)
  const endDate = sameDay ? '' : dateWithWeekday(last, last.year !== first.year)
  if (ev.allDay) {
    return sameDay ? `${startText} 終日` : `${startText}〜${endDate} 終日`
  }
  const endText = sameDay ? timeOf(ev.end) : `${endDate} ${timeOf(ev.end)}`
  return `${startText} ${timeOf(ev.start)}〜${endText}`
}

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

function repeatKind(r: Repeat): string {
  switch (r.type) {
    case 'daily':
      return '毎日'
    case 'weekly': {
      const days = (r.weekdays ?? [])
        .map((c) => WEEKDAY_CODES.indexOf(c))
        .filter((i) => i >= 0)
        .map((i) => `${weekdayLabel(i)}曜日`)
      return `毎週 ${days.join('・')}`
    }
    case 'monthly':
      return '毎月'
    case 'yearly':
      return '毎年'
  }
}

/**
 * 繰り返しの表示（「繰り返し：」の後ろ）。例「毎週 木曜日（10回）」「毎日（12月31日まで）」。
 * 終了日は、予定の開始と年が違う場合だけ年を付ける。繰り返さない予定は null。
 */
export function formatRepeat(ev: CalendarEvent): string | null {
  const r = ev.repeat
  if (!r) return null
  let end = ''
  if (r.endType === 'until' && r.until) {
    const until = parseIsoDate(r.until)
    const year = until.year !== parseIsoDate(ev.start).year ? `${until.year}年` : ''
    end = `（${year}${until.month}月${until.day}日まで）`
  } else if (r.endType === 'count' && r.count != null) {
    end = `（${r.count}回）`
  }
  const modified = ev.modified ? '（この回のみ変更済み）' : ''
  return `${repeatKind(r)}${end}${modified}`
}

/** カレンダー上の予定のボタンの読み上げ名。例「歯医者、2026年12月3日（木） 10:00〜11:00の詳細」 */
export function eventButtonLabel(ev: CalendarEvent): string {
  return `${ev.title}、${formatEventWhen(ev)}の詳細`
}
