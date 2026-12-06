import { describe, expect, it } from 'vitest'
import { COLOR_CHOICES, initialColor } from '../categoryColor'

// 追加の色の初期選択（画面設計書 第8章）

describe('initialColor', () => {
  it('まだ使われていない候補のうち表の先頭を選ぶ', () => {
    expect(initialColor(['red', 'blue'])).toBe('orange')
    expect(initialColor([])).toBe('red')
  })

  it('すべて使用済みなら赤', () => {
    expect(initialColor(COLOR_CHOICES.map((c) => c.value))).toBe('red')
  })

  it('候補は画面設計書 第4.4節の8色を表の順に持つ', () => {
    expect(COLOR_CHOICES.map((c) => `${c.value}:${c.label}`)).toEqual([
      'red:赤',
      'orange:オレンジ',
      'green:緑',
      'teal:青緑',
      'blue:青',
      'indigo:藍',
      'purple:紫',
      'pink:ピンク',
    ])
  })
})
