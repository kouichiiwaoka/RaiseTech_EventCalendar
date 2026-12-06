// ゴミ箱（画面設計書 第9章 MDL-08）と復元確認（第9.1節 MDL-09）に表示する文言を作る。

import type { CalendarEvent, TrashItem } from './api'
import { parseIsoDate, type CalendarDate } from './date'

/** 繰り返し全体を削除したもの（「（繰り返し）」を付け、繰り返しの内容も表示する） */
export function isWholeRepeat(ev: CalendarEvent): boolean {
  return ev.originalStart == null && ev.repeat != null
}

/** タイトルの後ろに付ける区別。「（繰り返し）」「（この回のみ）」、単発の予定は空文字 */
export function trashKindLabel(ev: CalendarEvent): string {
  if (ev.originalStart != null) return '（この回のみ）'
  return isWholeRepeat(ev) ? '（繰り返し）' : ''
}

/** 「12月1日」。today と年が違う場合だけ年を付ける */
function shortDate(d: CalendarDate, today: CalendarDate): string {
  const year = d.year !== today.year ? `${d.year}年` : ''
  return `${year}${d.month}月${d.day}日`
}

/** 「12月1日に削除・12月31日に完全に削除」。today（日本時間の今日）と年が違う日付だけ年を付ける */
export function trashDatesLabel(item: TrashItem, today: CalendarDate): string {
  const deleted = shortDate(parseIsoDate(item.deletedAt), today)
  const purge = shortDate(parseIsoDate(item.purgeOn), today)
  return `${deleted}に削除・${purge}に完全に削除`
}
