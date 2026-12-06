<script setup lang="ts">
import type { ViewType } from '@/lib/date'

// categoriesReady: カテゴリを取得できている（取得前・失敗中は「カテゴリ」「ゴミ箱」を押せない。ゴミ箱の行の色にカテゴリを使う）
defineProps<{ view: ViewType; periodLabel: string; categoriesReady?: boolean }>()
const emit = defineEmits<{
  today: []
  prev: []
  next: []
  changeView: [view: ViewType]
  categories: []
  trash: []
  add: []
}>()

const views: { value: ViewType; label: string }[] = [
  { value: 'month', label: '月' },
  { value: 'week', label: '週' },
  { value: 'day', label: '日' },
]
</script>

<template>
  <header class="header">
    <div class="nav">
      <button type="button" @click="emit('today')">今日</button>
      <button type="button" aria-label="前の期間" @click="emit('prev')">&lt;</button>
      <button type="button" aria-label="次の期間" @click="emit('next')">&gt;</button>
      <h1 class="period">{{ periodLabel }}</h1>
    </div>
    <div class="views" role="group" aria-label="表示の切り替え">
      <button
        v-for="v in views"
        :key="v.value"
        type="button"
        :class="{ selected: view === v.value }"
        :aria-pressed="view === v.value"
        @click="emit('changeView', v.value)"
      >
        {{ v.label }}
      </button>
    </div>
    <button type="button" class="categories" :disabled="!categoriesReady" @click="emit('categories')">カテゴリ</button>
    <button type="button" class="trash" :disabled="!categoriesReady" @click="emit('trash')">ゴミ箱</button>
    <button type="button" class="add" @click="emit('add')">＋予定を追加</button>
  </header>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  border-bottom: 1px solid #ddd;
}
.nav {
  display: flex;
  align-items: center;
  gap: 8px;
}
.period {
  margin: 0 0 0 8px;
  font-size: 1.25rem;
}
button {
  padding: 4px 12px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.views {
  display: flex;
  margin-left: auto;
}
.categories {
  margin-left: 16px;
}
.trash {
  margin-left: 8px;
}
button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.add {
  margin-left: 8px;
  border-color: #1565c0;
  background: #1565c0;
  color: #fff;
}
.views button {
  border-radius: 0;
}
.views button:first-child {
  border-radius: 4px 0 0 4px;
}
.views button:last-child {
  border-radius: 0 4px 4px 0;
}
.views button.selected {
  background: #1565c0;
  border-color: #1565c0;
  color: #fff;
  font-weight: bold;
}
</style>
