// 予定の追加・編集モーダル（画面設計書 第6章 MDL-02）の入力値の扱い。
// 入力のルールは機能仕様書 第2.1・2.2節、文言は backend/README.md「エラーの応答」に揃える。
// 日付・時刻は入力欄の文字列（"2026-12-03"・"10:00"）のまま持ち、日本時間として扱う。

import type { CalendarEvent, EventInput, Repeat } from '@/lib/api'
import {
  addDays,
  dayOfWeek,
  daysInMonth,
  diffDays,
  minutesInTokyo,
  parseIsoDate,
  todayInTokyo,
  toIsoDate,
  visibleRange,
  type CalendarDate,
  type ViewType,
} from '@/lib/date'

export const MAX_TITLE_LENGTH = 100
export const MAX_DESCRIPTION_LENGTH = 2000
export const MAX_PERIOD_DAYS = 366

/** 曜日の値。日曜から順（Repeat.weekdays と同じ） */
export const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

export type RepeatType = 'none' | Repeat['type']

export type EventForm = {
  title: string
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  repeatType: RepeatType
  weekdays: string[]
  endType: Repeat['endType']
  until: string
  /** 入力欄の値のまま持つ（数値の入力欄は数値を返すことがある） */
  count: string | number
  categoryId: number | null
  description: string
}

/**
 * 編集する予定と範囲。single は単発の予定、occurrence は「この予定のみ」（event は回）、
 * all は「すべての予定」（event は GET /api/events/{id} の元の予定）
 */
export type EditTarget = { scope: 'single' | 'occurrence' | 'all'; event: CalendarEvent }

/** 入力の誤り。キーはAPIの fields と同じ（title・start・end・repeat.count など） */
export type FormErrors = Record<string, string>

/** 誤りの欄の並び（最初の誤りの欄へ入力位置を移すため） */
export const FIELD_ORDER = [
  'title',
  'start',
  'end',
  'repeat.type',
  'repeat.weekdays',
  'repeat.endType',
  'repeat.until',
  'repeat.count',
  'categoryId',
  'description',
] as const

const pad = (n: number) => String(n).padStart(2, '0')

function formatTime(minute: number): string {
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`
}

/** 日付と時刻を、ある基準からの通算の分にする（長さの計算用） */
function toMinutes(date: string, time: string): number {
  const d = parseIsoDate(date)
  const days = Date.UTC(d.year, d.month - 1, d.day) / 86_400_000
  const [h, m] = time.split(':').map(Number)
  return days * 1440 + h! * 60 + m!
}

function fromMinutes(total: number): { date: string; time: string } {
  const days = Math.floor(total / 1440)
  const t = new Date(days * 86_400_000)
  const date: CalendarDate = { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() }
  return { date: toIsoDate(date), time: formatTime(total - days * 1440) }
}

/**
 * 指定した日の、現在時刻の次の正時から1時間。
 * 現在時刻が23時台の場合は23:00〜翌0:00とする（画面設計書 第4.2節）。
 */
export function nextHourSlot(date: CalendarDate, now: Date) {
  const hour = Math.min(Math.floor(minutesInTokyo(now) / 60) + 1, 23)
  const end = hour + 1
  return {
    startDate: toIsoDate(date),
    startTime: formatTime(hour * 60),
    endDate: toIsoDate(end === 24 ? addDays(date, 1) : date),
    endTime: formatTime((end % 24) * 60),
  }
}

/** 表示中の期間（月表示はその月の1日〜末日、週・日表示は表示する日） */
export function displayedPeriod(base: CalendarDate, view: ViewType) {
  if (view === 'month') {
    return {
      start: { year: base.year, month: base.month, day: 1 },
      end: { year: base.year, month: base.month, day: daysInMonth(base.year, base.month) },
    }
  }
  return visibleRange(base, view)
}

function formWith(date: CalendarDate, slot: Pick<EventForm, 'allDay' | 'startDate' | 'startTime' | 'endDate' | 'endTime'>): EventForm {
  return {
    title: '',
    ...slot,
    repeatType: 'none',
    weekdays: [WEEKDAY_CODES[dayOfWeek(date)]!],
    endType: 'none',
    until: '',
    count: '',
    categoryId: null,
    description: '',
  }
}

/** 月表示で日付の空いている部分を選んだときの初期値（画面設計書 第4.2節） */
export function formOnDate(date: CalendarDate, now: Date): EventForm {
  return formWith(date, { allDay: false, ...nextHourSlot(date, now) })
}

/**
 * 週・日表示で時間軸の空いている時間帯を選んだときの初期値（画面設計書 第4.3節）。
 * 選んだ位置（0時からの分）を30分単位に切り捨てた時刻から1時間。範囲外の値は0:00〜23:30に収める。
 */
export function formAtMinute(date: CalendarDate, minute: number): EventForm {
  const start = Math.min(Math.max(Math.floor(minute / 30) * 30, 0), 23 * 60 + 30)
  const end = start + 60
  return formWith(date, {
    allDay: false,
    startDate: toIsoDate(date),
    startTime: formatTime(start),
    endDate: toIsoDate(end >= 1440 ? addDays(date, 1) : date),
    endTime: formatTime(end % 1440),
  })
}

/** 週・日表示で終日欄の空いている部分を選んだときの初期値（その日の終日予定） */
export function allDayFormOn(date: CalendarDate): EventForm {
  const iso = toIsoDate(date)
  return formWith(date, { allDay: true, startDate: iso, startTime: '', endDate: iso, endTime: '' })
}

/**
 * 「＋予定を追加」の初期値（画面設計書 第4.1節）。
 * 表示中の期間に今日を含む場合は今日、含まない場合は期間の初日の、次の正時から1時間。
 */
export function newEventForm(base: CalendarDate, view: ViewType, now: Date): EventForm {
  const { start, end } = displayedPeriod(base, view)
  const today = todayInTokyo(now)
  const inPeriod = diffDays(start, today) >= 0 && diffDays(today, end) >= 0
  const date = inPeriod ? today : start
  return formWith(date, { allDay: false, ...nextHourSlot(date, now) })
}

/** 開始日の曜日の値 */
export function startWeekday(form: EventForm): string | null {
  if (!isDate(form.startDate)) return null
  return WEEKDAY_CODES[dayOfWeek(parseIsoDate(form.startDate))]!
}

/**
 * 開始日時を変える。予定の長さを保ったまま終了日時も動かし、
 * 新しい開始日の曜日を毎週の曜日に加える（画面設計書 第6.1節）。
 */
export function changeStart(form: EventForm, startDate: string, startTime: string): EventForm {
  const next = { ...form, startDate, startTime }
  if (form.allDay) {
    if (isDate(form.startDate) && isDate(form.endDate) && isDate(startDate)) {
      const days = diffDays(parseIsoDate(form.startDate), parseIsoDate(form.endDate))
      next.endDate = toIsoDate(addDays(parseIsoDate(startDate), days))
    }
  } else if (
    isDate(form.startDate) &&
    isTime(form.startTime) &&
    isDate(form.endDate) &&
    isTime(form.endTime) &&
    isDate(startDate) &&
    isTime(startTime)
  ) {
    const length = toMinutes(form.endDate, form.endTime) - toMinutes(form.startDate, form.startTime)
    const end = fromMinutes(toMinutes(startDate, startTime) + length)
    next.endDate = end.date
    next.endTime = end.time
  }
  const wd = startWeekday(next)
  if (wd && !next.weekdays.includes(wd)) next.weekdays = [...next.weekdays, wd]
  return next
}

/**
 * 終日を切り替える。オフに戻したときは、開始日の次の正時から1時間を時刻の初期値にする（画面設計書 第6.1節）。
 * 終日の終了日は、時刻付きの終了日をそのまま使う。
 */
export function changeAllDay(form: EventForm, allDay: boolean, now: Date): EventForm {
  if (allDay) {
    const endDate = isDate(form.endDate) && form.endDate >= form.startDate ? form.endDate : form.startDate
    return { ...form, allDay, endDate }
  }
  if (!isDate(form.startDate)) return { ...form, allDay }
  return { ...form, allDay, ...nextHourSlot(parseIsoDate(form.startDate), now) }
}

function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = parseIsoDate(s)
  return d.month >= 1 && d.month <= 12 && d.day >= 1 && d.day <= daysInMonth(d.year, d.month) && d.year >= 1900 && d.year <= 9998
}

function isTime(s: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(s)
  return m != null && Number(m[1]) < 24 && Number(m[2]) < 60
}

/**
 * 開始・終了の誤りを付ける欄（日付・時刻）。形式が誤っている欄を返し、
 * どちらの形式も正しい誤り（前後関係・期間・サーバーの誤り）は両方の欄とする。終日は日付だけ。
 */
export function invalidWhenParts(form: EventForm, side: 'start' | 'end'): { date: boolean; time: boolean } {
  if (form.allDay) return { date: true, time: false }
  const date = !isDate(side === 'start' ? form.startDate : form.endDate)
  const time = !isTime(side === 'start' ? form.startTime : form.endTime)
  if (!date && !time) return { date: true, time: true }
  return { date, time }
}

/** 入力を確かめる（機能仕様書 第2.1・2.2節）。問題が無ければ空のオブジェクト */
export function validateForm(form: EventForm): FormErrors {
  const errors: FormErrors = {}
  const title = form.title.trim()
  if (title === '') errors.title = 'タイトルを入力してください。'
  else if ([...title].length > MAX_TITLE_LENGTH) errors.title = 'タイトルは100文字以内で入力してください。'
  if ([...form.description].length > MAX_DESCRIPTION_LENGTH)
    errors.description = '説明は2000文字以内で入力してください。'

  if (form.allDay) {
    const okS = isDate(form.startDate)
    const okE = isDate(form.endDate)
    if (!okS) errors.start = '開始日を正しく入力してください。'
    if (!okE) errors.end = '終了日を正しく入力してください。'
    if (okS && okE) {
      // 開始日と終了日を含む日数（APIと同じ数え方）
      const days = diffDays(parseIsoDate(form.startDate), parseIsoDate(form.endDate)) + 1
      if (days < 1) errors.end = '終了日は開始日以降にしてください。'
      else if (days > MAX_PERIOD_DAYS) errors.end = '予定の期間は366日以内にしてください。'
    }
  } else {
    const okS = isDate(form.startDate) && isTime(form.startTime)
    const okE = isDate(form.endDate) && isTime(form.endTime)
    if (!okS) errors.start = '開始日時を正しく入力してください。'
    if (!okE) errors.end = '終了日時を正しく入力してください。'
    if (okS && okE) {
      const length = toMinutes(form.endDate, form.endTime) - toMinutes(form.startDate, form.startTime)
      if (length <= 0) errors.end = '終了日時は開始日時より後にしてください。'
      else if (length > MAX_PERIOD_DAYS * 1440) errors.end = '予定の期間は366日以内にしてください。'
    }
  }

  if (form.repeatType !== 'none') {
    if (form.repeatType === 'weekly') {
      const wd = startWeekday(form)
      if (form.weekdays.length === 0) errors['repeat.weekdays'] = '曜日を1つ以上選んでください。'
      else if (wd && !form.weekdays.includes(wd))
        errors['repeat.weekdays'] = '曜日には開始日の曜日を含めてください。'
    }
    if (form.endType === 'until') {
      if (!isDate(form.until)) errors['repeat.until'] = '繰り返しの終了日を正しく入力してください。'
      else if (isDate(form.startDate) && form.until < form.startDate)
        errors['repeat.until'] = '繰り返しの終了日は開始日以降にしてください。'
    }
    if (form.endType === 'count') {
      // 数値の入力欄は数値を返すことがあるため文字列にして確かめる
      const text = String(form.count).trim()
      const n = Number(text)
      if (!/^\d+$/.test(text) || n < 1 || n > 999)
        errors['repeat.count'] = '回数は1〜999回で入力してください。'
    }
  }
  return errors
}

/** 誤りのうち、画面で最初に並ぶ欄 */
export function firstErrorField(errors: FormErrors): string | null {
  return FIELD_ORDER.find((k) => k in errors) ?? Object.keys(errors)[0] ?? null
}

/**
 * 登録済みの予定を編集の初期値にする（画面設計書 第6.1節）。
 * APIの日時は日本時間（+09:00）で返るため、文字列から日付と時刻を切り出す。
 * withRepeat が false（「この予定のみ」の編集）なら繰り返しを「なし」として読む（繰り返しの欄を検証しないため）。
 */
export function eventToForm(ev: CalendarEvent, withRepeat = true): EventForm {
  const startDate = ev.start.slice(0, 10)
  const repeat = withRepeat ? (ev.repeat ?? null) : null
  return {
    title: ev.title,
    allDay: ev.allDay,
    startDate,
    startTime: ev.allDay ? '' : ev.start.slice(11, 16),
    endDate: ev.end.slice(0, 10),
    endTime: ev.allDay ? '' : ev.end.slice(11, 16),
    repeatType: repeat?.type ?? 'none',
    weekdays:
      repeat?.type === 'weekly' && repeat.weekdays
        ? WEEKDAY_CODES.filter((c) => repeat.weekdays!.includes(c))
        : [WEEKDAY_CODES[dayOfWeek(parseIsoDate(startDate))]!],
    endType: repeat?.endType ?? 'none',
    until: repeat?.until ?? '',
    count: repeat?.count ?? '',
    categoryId: ev.categoryId,
    description: ev.description ?? '',
  }
}

/**
 * 「すべての予定」の保存の前に、1回分の変更の破棄の確認（MDL-04）が要るか。
 * 元が繰り返し予定で、繰り返し規則・開始日時・終日の有無のいずれかを変えた場合（APIが1回分の変更を破棄する条件）。
 * 送る本文の形に揃えて比べる。original は GET /api/events/{id} の予定（初回の日時と規則）。
 * APIは時刻付きの日時を toEventInput と同じ形（"2026-12-07T09:00:00+09:00"）で返す前提で、文字列のまま比べる
 */
export function needsDiscardConfirm(original: CalendarEvent, form: EventForm): boolean {
  if (!original.repeat) return false
  const next = toEventInput(form)
  return (
    next.allDay !== original.allDay ||
    next.start !== original.start ||
    JSON.stringify(next.repeat) !== JSON.stringify(normalizeRepeat(original.repeat))
  )
}

function normalizeRepeat(r: Repeat): Repeat {
  return {
    type: r.type,
    weekdays: r.type === 'weekly' ? WEEKDAY_CODES.filter((c) => r.weekdays?.includes(c)) : null,
    endType: r.endType,
    until: r.endType === 'until' ? r.until : null,
    count: r.endType === 'count' ? r.count : null,
  }
}

/** 「この予定のみ」の変更で送る本文（repeat を含めない） */
export function toOccurrenceInput(form: EventForm): Omit<EventInput, 'repeat'> {
  const { repeat: _omit, ...rest } = toEventInput(form)
  return rest
}

/** APIへ送る本文にする。検証を通った入力に使う */
export function toEventInput(form: EventForm): EventInput {
  const repeat: Repeat | null =
    form.repeatType === 'none'
      ? null
      : {
          type: form.repeatType,
          weekdays:
            form.repeatType === 'weekly'
              ? WEEKDAY_CODES.filter((c) => form.weekdays.includes(c))
              : null,
          endType: form.endType,
          until: form.endType === 'until' ? form.until : null,
          count: form.endType === 'count' ? Number(form.count) : null,
        }
  return {
    title: form.title,
    description: form.description === '' ? null : form.description,
    allDay: form.allDay,
    start: form.allDay ? form.startDate : `${form.startDate}T${form.startTime}:00+09:00`,
    end: form.allDay ? form.endDate : `${form.endDate}T${form.endTime}:00+09:00`,
    categoryId: form.categoryId,
    repeat,
  }
}
