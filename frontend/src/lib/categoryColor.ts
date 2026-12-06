// カテゴリの色名（DBに保存する値）と表示色の対応（画面設計書 第4.4節）。
// どの色も白い文字とのコントラスト比4.5以上。

const COLORS: Record<string, string> = {
  red: '#C62828',
  orange: '#B45309',
  green: '#2E7D32',
  teal: '#00796B',
  blue: '#1565C0',
  indigo: '#3949AB',
  purple: '#7B1FA2',
  pink: '#AD1457',
}

/** 色の候補（画面設計書 第4.4節の表の順）。label は色の名前 */
export const COLOR_CHOICES: { value: string; label: string; hex: string }[] = [
  { value: 'red', label: '赤', hex: COLORS.red! },
  { value: 'orange', label: 'オレンジ', hex: COLORS.orange! },
  { value: 'green', label: '緑', hex: COLORS.green! },
  { value: 'teal', label: '青緑', hex: COLORS.teal! },
  { value: 'blue', label: '青', hex: COLORS.blue! },
  { value: 'indigo', label: '藍', hex: COLORS.indigo! },
  { value: 'purple', label: '紫', hex: COLORS.purple! },
  { value: 'pink', label: 'ピンク', hex: COLORS.pink! },
]

/** 追加の色の初期選択。まだ使われていない候補のうち表の先頭、すべて使用済みなら赤（画面設計書 第8章） */
export function initialColor(usedColors: Iterable<string>): string {
  const used = new Set(usedColors)
  return COLOR_CHOICES.find((c) => !used.has(c.value))?.value ?? 'red'
}

/** カテゴリ未設定（および未知の色名）の表示色 */
export const UNCATEGORIZED_COLOR = '#616161'

export function displayColor(colorName: string | null | undefined): string {
  return (colorName && COLORS[colorName]) || UNCATEGORIZED_COLOR
}
