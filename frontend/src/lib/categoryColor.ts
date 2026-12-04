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

/** カテゴリ未設定（および未知の色名）の表示色 */
export const UNCATEGORIZED_COLOR = '#616161'

export function displayColor(colorName: string | null | undefined): string {
  return (colorName && COLORS[colorName]) || UNCATEGORIZED_COLOR
}
