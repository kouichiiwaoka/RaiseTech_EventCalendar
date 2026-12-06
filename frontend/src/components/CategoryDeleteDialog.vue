<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useEscape } from '@/composables/useEscape'
import { ApiError, deleteCategory, fetchCategoryUsage, type Category } from '@/lib/api'

// カテゴリの削除確認（画面設計書 第8.1節 MDL-07）。カテゴリ管理（MDL-06）の上に重ねて表示する。
// 件数は開いたときにバックエンドから取得する。件数が分かるまでは削除を押せない。
// 送信中はキャンセル・Esc を受けない（送信した削除は取り消せず、閉じても結果が分からなくなるため）
const props = defineProps<{ category: Category }>()
const emit = defineEmits<{
  cancel: []
  /** 削除した（既に無かった 404 を含む） */
  deleted: []
}>()

const count = ref<number | null>(null)
const usageFailed = ref(false)
const sending = ref(false)
const failed = ref(false)
let controller: AbortController | null = null

async function loadUsage() {
  controller?.abort()
  controller = new AbortController()
  usageFailed.value = false
  count.value = null
  try {
    const usage = await fetchCategoryUsage(props.category.id, controller.signal)
    count.value = usage.eventCount
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    usageFailed.value = true
  }
}

useEscape(cancel)

function cancel() {
  if (!sending.value) emit('cancel')
}

async function submit() {
  if (sending.value || count.value == null) return
  sending.value = true
  failed.value = false
  try {
    await deleteCategory(props.category.id)
    emit('deleted')
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) emit('deleted')
    else failed.value = true
  } finally {
    sending.value = false
  }
}

defineExpose({ isSending: () => sending.value })

const cancelButton = ref<HTMLButtonElement | null>(null)
onMounted(() => {
  cancelButton.value?.focus()
  void loadUsage()
})
onUnmounted(() => controller?.abort())
</script>

<template>
  <div class="overlay">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="delete-category-title">
      <h2 id="delete-category-title">カテゴリの削除</h2>
      <p v-if="failed" class="failed" role="alert">削除できませんでした。</p>
      <p v-if="count != null" class="message" data-testid="delete-category-message">
        カテゴリ『{{ category.name }}』を削除しますか？このカテゴリの予定{{ count }}件は『カテゴリ未設定』になります。予定は削除されません。
      </p>
      <div v-else-if="usageFailed" class="failed" role="alert">
        <span>影響する予定の件数を確認できませんでした。</span>
        <button type="button" @click="loadUsage">再試行</button>
      </div>
      <p v-else class="message" role="status">件数を確認中…</p>
      <div class="actions">
        <button ref="cancelButton" type="button" :disabled="sending" @click="cancel">キャンセル</button>
        <button type="button" class="danger" :disabled="sending || count == null" @click="submit">
          {{ sending ? '削除中…' : '削除' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 20%);
}
.dialog {
  box-sizing: border-box;
  width: min(400px, calc(100vw - 32px));
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
h2 {
  margin: 0 0 12px;
  font-size: 1.1rem;
}
.message {
  margin: 0 0 16px;
  overflow-wrap: anywhere;
}
.failed {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  padding: 6px 10px;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
button {
  padding: 4px 16px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.actions .danger {
  border-color: #c62828;
  background: #c62828;
  color: #fff;
}
button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
