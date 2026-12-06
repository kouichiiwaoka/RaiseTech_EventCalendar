<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useEscape } from '@/composables/useEscape'
import { fetchEvent, type CalendarEvent } from '@/lib/api'

// 繰り返し予定の対象範囲の選択（画面設計書 第7.1節 MDL-03）。予定詳細の上に重ねて表示する。
// 「すべての予定」は、初回の日時と繰り返し規則を取得してから編集モーダルを開く（画面設計書 第6.1節）
const props = defineProps<{ event: CalendarEvent }>()
const emit = defineEmits<{
  cancel: []
  /** 「この予定のみ」は回のまま、「すべての予定」は取得した元の予定を渡す */
  next: [scope: 'occurrence' | 'all', target: CalendarEvent]
}>()

const scope = ref<'occurrence' | 'all'>('occurrence')
const loading = ref(false)
const loadFailed = ref(false)
let controller: AbortController | null = null

useEscape(cancel)

function cancel() {
  controller?.abort()
  emit('cancel')
}

async function next() {
  if (loading.value) return
  loadFailed.value = false
  if (scope.value === 'occurrence') {
    emit('next', 'occurrence', props.event)
    return
  }
  const c = new AbortController()
  controller = c
  loading.value = true
  try {
    const parent = await fetchEvent(props.event.id, c.signal)
    if (!c.signal.aborted) emit('next', 'all', parent)
  } catch {
    // 中断（キャンセルで閉じた）以外は、もう一度「次へ」で取得できるようにする
    if (!c.signal.aborted) loadFailed.value = true
  } finally {
    if (controller === c) controller = null
    loading.value = false
  }
}

const dialog = ref<HTMLElement | null>(null)
onMounted(() => dialog.value?.querySelector<HTMLInputElement>('input:checked')?.focus())
onUnmounted(() => controller?.abort())
</script>

<template>
  <div class="overlay">
    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="repeat-scope-title">
      <h2 id="repeat-scope-title">繰り返し予定の編集</h2>
      <p v-if="loadFailed" class="failed" role="alert">予定を読み込めませんでした。</p>
      <div class="options" role="radiogroup" aria-labelledby="repeat-scope-title">
        <label><input v-model="scope" type="radio" value="occurrence" /> この予定のみ</label>
        <label><input v-model="scope" type="radio" value="all" /> すべての予定</label>
      </div>
      <div class="actions">
        <button type="button" @click="cancel">キャンセル</button>
        <button type="button" class="primary" :disabled="loading" @click="next">次へ</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 20%);
}
.dialog {
  box-sizing: border-box;
  width: min(360px, calc(100vw - 32px));
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
h2 {
  margin: 0 0 12px;
  font-size: 1.1rem;
}
.failed {
  margin: 0 0 12px;
  padding: 6px 10px;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
.options {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.actions button {
  padding: 4px 16px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.actions .primary {
  border-color: #1976d2;
  background: #1976d2;
  color: #fff;
}
.actions button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
