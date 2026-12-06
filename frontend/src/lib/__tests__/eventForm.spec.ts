import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../api'
import {
  changeAllDay,
  changeStart,
  allDayFormOn,
  eventToForm,
  needsDiscardConfirm,
  toOccurrenceInput,
  firstErrorField,
  formAtMinute,
  formOnDate,
  invalidWhenParts,
  newEventForm,
  toEventInput,
  validateForm,
  type EventForm,
} from '../eventForm'

// 日本時間の時刻を Date にする
const jst = (s: string) => new Date(`${s}+09:00`)
const dec5 = { year: 2026, month: 12, day: 5 }

function form(over: Partial<EventForm> = {}): EventForm {
  return {
    title: '会議',
    allDay: false,
    startDate: '2026-12-05',
    startTime: '11:00',
    endDate: '2026-12-05',
    endTime: '12:00',
    repeatType: 'none',
    weekdays: ['SA'],
    endType: 'none',
    until: '',
    count: '',
    categoryId: null,
    description: '',
    ...over,
  }
}

describe('開始・終了の誤りを付ける欄', () => {
  it.each([
    ['時刻だけ不正', form({ startTime: '' }), 'start', { date: false, time: true }],
    ['日付だけ不正', form({ endDate: '' }), 'end', { date: true, time: false }],
    ['両方不正', form({ startDate: '', startTime: '' }), 'start', { date: true, time: true }],
    ['形式は正しい（前後関係など）', form({ endTime: '10:00' }), 'end', { date: true, time: true }],
    ['終日は日付だけ', form({ allDay: true, startDate: '', startTime: '' }), 'start', { date: true, time: false }],
  ] as const)('%s', (_, f, side, expected) => {
    expect(invalidWhenParts(f, side)).toEqual(expected)
  })
})

describe('「＋予定を追加」の初期値', () => {
  it('表示中の期間に今日を含む場合は、今日の次の正時から1時間', () => {
    const f = newEventForm(dec5, 'month', jst('2026-12-05T10:20:00'))
    expect([f.startDate, f.startTime, f.endDate, f.endTime]).toEqual(['2026-12-05', '11:00', '2026-12-05', '12:00'])
    expect(f).toMatchObject({ title: '', allDay: false, repeatType: 'none', categoryId: null, weekdays: ['SA'] })
  })

  it('正時ちょうどは次の正時から', () => {
    const f = newEventForm(dec5, 'day', jst('2026-12-05T10:00:00'))
    expect(f.startTime).toBe('11:00')
  })

  it('月表示で今日を含まない月は、その月の1日（格子の前月の日付ではない）', () => {
    const f = newEventForm({ year: 2027, month: 1, day: 5 }, 'month', jst('2026-12-05T10:20:00'))
    expect(f.startDate).toBe('2027-01-01')
  })

  it('月表示の格子に今日が入っていても、表示中の月に含まなければ月の1日', () => {
    // 2027年1月の格子は 2026-12-27 から始まる
    const f = newEventForm({ year: 2027, month: 1, day: 1 }, 'month', jst('2026-12-30T10:20:00'))
    expect(f.startDate).toBe('2027-01-01')
  })

  it('週表示で今日を含まない週は、その週の日曜日', () => {
    const f = newEventForm({ year: 2026, month: 12, day: 9 }, 'week', jst('2026-12-05T10:20:00'))
    expect(f.startDate).toBe('2026-12-06')
    expect(f.weekdays).toEqual(['SU'])
  })

  it('23時台は23:00〜翌0:00', () => {
    const f = newEventForm({ year: 2026, month: 12, day: 31 }, 'day', jst('2026-12-31T23:30:00'))
    expect([f.startDate, f.startTime, f.endDate, f.endTime]).toEqual(['2026-12-31', '23:00', '2027-01-01', '00:00'])
  })
})

describe('開始日時の変更', () => {
  it('予定の長さを保って終了日時も動かす（日をまたぐ場合を含む）', () => {
    const f = changeStart(form({ endTime: '13:30' }), '2026-12-05', '22:00')
    expect([f.endDate, f.endTime]).toEqual(['2026-12-06', '00:30'])
  })

  it('終日は日数を保つ', () => {
    const f = changeStart(form({ allDay: true, endDate: '2026-12-07' }), '2026-12-30', '11:00')
    expect(f.endDate).toBe('2027-01-01')
  })

  it('新しい開始日の曜日を毎週の曜日に加える', () => {
    const f = changeStart(form({ weekdays: ['SA'] }), '2026-12-07', '11:00')
    expect(f.weekdays).toContain('MO')
  })
})

describe('終日の切り替え', () => {
  it('オフに戻すと、開始日の次の正時から1時間', () => {
    const on = changeAllDay(form({ startDate: '2026-12-10' }), true, jst('2026-12-05T15:10:00'))
    expect(on.allDay).toBe(true)
    const off = changeAllDay(on, false, jst('2026-12-05T15:10:00'))
    expect([off.startDate, off.startTime, off.endDate, off.endTime]).toEqual(['2026-12-10', '16:00', '2026-12-10', '17:00'])
  })
})

describe('入力の確認', () => {
  const cases: [string, Partial<EventForm>, string, string][] = [
    ['タイトルが空白のみ', { title: ' 　' }, 'title', 'タイトルを入力してください。'],
    ['タイトルが101文字', { title: 'あ'.repeat(101) }, 'title', 'タイトルは100文字以内で入力してください。'],
    ['説明が2001文字', { description: 'a'.repeat(2001) }, 'description', '説明は2000文字以内で入力してください。'],
    ['終了が開始と同じ', { endTime: '11:00' }, 'end', '終了日時は開始日時より後にしてください。'],
    ['終了日時が空', { endTime: '' }, 'end', '終了日時を正しく入力してください。'],
    ['時刻付きで366日を超える', { endDate: '2027-12-06', endTime: '11:01' }, 'end', '予定の期間は366日以内にしてください。'],
    ['終日で終了日が開始日より前', { allDay: true, endDate: '2026-12-04' }, 'end', '終了日は開始日以降にしてください。'],
    ['終日で367日', { allDay: true, endDate: '2027-12-06' }, 'end', '予定の期間は366日以内にしてください。'],
    ['毎週で開始日の曜日を含まない', { repeatType: 'weekly', weekdays: ['MO'] }, 'repeat.weekdays', '曜日には開始日の曜日を含めてください。'],
    ['毎週で曜日なし', { repeatType: 'weekly', weekdays: [] }, 'repeat.weekdays', '曜日を1つ以上選んでください。'],
    ['繰り返しの終了日が開始日より前', { repeatType: 'daily', endType: 'until', until: '2026-12-04' }, 'repeat.until', '繰り返しの終了日は開始日以降にしてください。'],
    ['繰り返しの終了日が空', { repeatType: 'daily', endType: 'until', until: '' }, 'repeat.until', '繰り返しの終了日を正しく入力してください。'],
    ['回数0', { repeatType: 'daily', endType: 'count', count: '0' }, 'repeat.count', '回数は1〜999回で入力してください。'],
    ['回数1000', { repeatType: 'daily', endType: 'count', count: '1000' }, 'repeat.count', '回数は1〜999回で入力してください。'],
  ]
  it.each(cases)('%s', (_, over, field, message) => {
    expect(validateForm(form(over))).toEqual({ [field]: message })
  })

  it('上限ちょうどは通る', () => {
    expect(validateForm(form({ title: 'あ'.repeat(100), description: 'a'.repeat(2000) }))).toEqual({})
    expect(validateForm(form({ endDate: '2027-12-06', endTime: '11:00' }))).toEqual({}) // ちょうど366日
    expect(validateForm(form({ allDay: true, endDate: '2027-12-05' }))).toEqual({}) // 両端を含めて366日
    expect(validateForm(form({ allDay: true, endDate: '2026-12-05' }))).toEqual({})
    expect(validateForm(form({ repeatType: 'daily', endType: 'count', count: '999' }))).toEqual({})
    expect(validateForm(form({ repeatType: 'daily', endType: 'until', until: '2026-12-05' }))).toEqual({})
  })

  it('繰り返しがなしなら、繰り返しの欄は確かめない', () => {
    expect(validateForm(form({ endType: 'count', count: '0', weekdays: [] }))).toEqual({})
  })

  it('最初の誤りの欄は画面の並び順で選ぶ', () => {
    expect(firstErrorField({ description: 'x', end: 'x', title: 'x' })).toBe('title')
    expect(firstErrorField({ 'repeat.count': 'x', end: 'x' })).toBe('end')
    expect(firstErrorField({})).toBeNull()
  })
})

describe('送信する本文', () => {
  it('時刻付きは +09:00 付き、説明が空・カテゴリ未設定は null、繰り返しなしは null', () => {
    expect(toEventInput(form({ title: ' 会議 ' }))).toEqual({
      title: ' 会議 ',
      description: null,
      allDay: false,
      start: '2026-12-05T11:00:00+09:00',
      end: '2026-12-05T12:00:00+09:00',
      categoryId: null,
      repeat: null,
    })
  })

  it('終日は日付だけ', () => {
    const b = toEventInput(form({ allDay: true, endDate: '2026-12-06', categoryId: 2, description: '説明' }))
    expect(b).toMatchObject({ allDay: true, start: '2026-12-05', end: '2026-12-06', categoryId: 2, description: '説明' })
  })

  it('毎週・回数は曜日を日曜から順に、終了日は送らない', () => {
    const b = toEventInput(form({ repeatType: 'weekly', weekdays: ['SA', 'MO'], endType: 'count', count: '10', until: '2027-01-01' }))
    expect(b.repeat).toEqual({ type: 'weekly', weekdays: ['MO', 'SA'], endType: 'count', until: null, count: 10 })
  })

  it('毎月・終了日は曜日と回数を送らない', () => {
    const b = toEventInput(form({ repeatType: 'monthly', endType: 'until', until: '2027-03-05', count: '3' }))
    expect(b.repeat).toEqual({ type: 'monthly', weekdays: null, endType: 'until', until: '2027-03-05', count: null })
  })
})

describe('空いている日付・時間帯を選んだときの初期値', () => {
  const slot = (f: EventForm) => [f.allDay, f.startDate, f.startTime, f.endDate, f.endTime]

  it('月表示は、その日の次の正時から1時間の時刻付き予定。曜日はその日', () => {
    const f = formOnDate({ year: 2026, month: 12, day: 3 }, jst('2026-12-05T10:20:00'))
    expect(slot(f)).toEqual([false, '2026-12-03', '11:00', '2026-12-03', '12:00'])
    expect(f.weekdays).toEqual(['TH'])
    expect(f.title).toBe('')
    expect(f.repeatType).toBe('none')
  })

  it('月表示で現在が23時台なら23:00〜翌0:00（年末は翌年へ）', () => {
    const f = formOnDate({ year: 2026, month: 12, day: 31 }, jst('2026-12-05T23:30:00'))
    expect(slot(f)).toEqual([false, '2026-12-31', '23:00', '2027-01-01', '00:00'])
  })

  it('時間軸は30分単位に切り捨てた時刻から1時間', () => {
    expect(slot(formAtMinute(dec5, 625))).toEqual([false, '2026-12-05', '10:00', '2026-12-05', '11:00'])
    expect(slot(formAtMinute(dec5, 659.9))).toEqual([false, '2026-12-05', '10:30', '2026-12-05', '11:30'])
    expect(slot(formAtMinute(dec5, 0))).toEqual([false, '2026-12-05', '00:00', '2026-12-05', '01:00'])
  })

  it('23:30以降は翌0:30まで。範囲外の値は0:00〜23:30に収める', () => {
    expect(slot(formAtMinute(dec5, 1430))).toEqual([false, '2026-12-05', '23:30', '2026-12-06', '00:30'])
    expect(slot(formAtMinute(dec5, 1440))).toEqual([false, '2026-12-05', '23:30', '2026-12-06', '00:30'])
    expect(slot(formAtMinute(dec5, -5))).toEqual([false, '2026-12-05', '00:00', '2026-12-05', '01:00'])
  })

  it('終日欄は、その日の終日予定。送る本文も日付だけ', () => {
    const f = allDayFormOn(dec5)
    expect([f.allDay, f.startDate, f.endDate]).toEqual([true, '2026-12-05', '2026-12-05'])
    expect(f.weekdays).toEqual(['SA'])
    expect(toEventInput({ ...f, title: '休暇' })).toMatchObject({ allDay: true, start: '2026-12-05', end: '2026-12-05' })
  })
})

describe('編集の初期値と、1回分の変更の破棄の確認（#52）', () => {
  const base: CalendarEvent = {
    id: 3,
    originalStart: null,
    title: '定例',
    description: null,
    allDay: false,
    start: '2026-12-07T09:00:00+09:00',
    end: '2026-12-07T09:30:00+09:00',
    categoryId: 1,
    repeat: { type: 'weekly', weekdays: ['MO', 'WE'], endType: 'count', until: null, count: 10 },
  }

  it('時刻付きの予定の日付・時刻と繰り返しを入れる。説明 null は空', () => {
    expect(eventToForm(base)).toEqual({
      title: '定例',
      allDay: false,
      startDate: '2026-12-07',
      startTime: '09:00',
      endDate: '2026-12-07',
      endTime: '09:30',
      repeatType: 'weekly',
      weekdays: ['MO', 'WE'],
      endType: 'count',
      until: '',
      count: 10,
      categoryId: 1,
      description: '',
    })
  })

  it('終日・複数日、終了日の繰り返し、繰り返しなし', () => {
    const f = eventToForm({
      ...base,
      allDay: true,
      start: '2026-12-31',
      end: '2027-01-02',
      description: 'メモ',
      repeat: { type: 'monthly', weekdays: null, endType: 'until', until: '2027-06-30', count: null },
    })
    expect(f).toMatchObject({ allDay: true, startDate: '2026-12-31', startTime: '', endDate: '2027-01-02', endTime: '' })
    expect(f).toMatchObject({ repeatType: 'monthly', endType: 'until', until: '2027-06-30', count: '', description: 'メモ' })
    expect(f.weekdays).toEqual(['TH'])
    expect(eventToForm({ ...base, repeat: null })).toMatchObject({ repeatType: 'none', endType: 'none', weekdays: ['MO'] })
  })

  it('「この予定のみ」では繰り返しを「なし」として読み、別の曜日へ移しても検証で止まらない。送る本文に repeat を含めない', () => {
    const f = eventToForm({ ...base, originalStart: base.start }, false)
    expect(f.repeatType).toBe('none')
    const moved = changeStart(f, '2026-12-10', '09:00')
    expect(validateForm(moved)).toEqual({})
    expect(toOccurrenceInput(moved)).toEqual({
      title: '定例',
      description: null,
      allDay: false,
      start: '2026-12-10T09:00:00+09:00',
      end: '2026-12-10T09:30:00+09:00',
      categoryId: 1,
    })
  })

  it('何も変えない・タイトルや終了だけ変えた場合は確認しない', () => {
    const f = eventToForm(base)
    expect(needsDiscardConfirm(base, f)).toBe(false)
    expect(needsDiscardConfirm(base, { ...f, count: '10' })).toBe(false)
    expect(needsDiscardConfirm(base, { ...f, title: '別名', description: 'x', categoryId: null, endTime: '10:00' })).toBe(false)
  })

  it('開始日・開始時刻・終日・繰り返しの種類・曜日・終了条件を変えた場合は確認する', () => {
    const f = eventToForm(base)
    expect(needsDiscardConfirm(base, changeStart(f, '2026-12-14', '09:00'))).toBe(true)
    expect(needsDiscardConfirm(base, changeStart(f, '2026-12-07', '09:30'))).toBe(true)
    expect(needsDiscardConfirm(base, { ...f, allDay: true })).toBe(true)
    expect(needsDiscardConfirm(base, { ...f, repeatType: 'daily' })).toBe(true)
    expect(needsDiscardConfirm(base, { ...f, repeatType: 'none' })).toBe(true)
    expect(needsDiscardConfirm(base, { ...f, weekdays: ['MO'] })).toBe(true)
    expect(needsDiscardConfirm(base, { ...f, count: 11 })).toBe(true)
    expect(needsDiscardConfirm(base, { ...f, endType: 'none' })).toBe(true)
  })

  it('元が繰り返し予定でなければ、繰り返しを付けても確認しない', () => {
    const single = { ...base, repeat: null }
    expect(needsDiscardConfirm(single, { ...eventToForm(single), repeatType: 'daily' })).toBe(false)
  })
})
