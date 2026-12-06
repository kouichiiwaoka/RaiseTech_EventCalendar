<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import CategoryDeleteDialog from '@/components/CategoryDeleteDialog.vue'
import { useEscape } from '@/composables/useEscape'
import { ApiError, createCategory, updateCategory, type Category, type CategoryInput } from '@/lib/api'
import { COLOR_CHOICES, displayColor, initialColor } from '@/lib/categoryColor'

// カテゴリ管理（画面設計書 第8章 MDL-06）。一覧・追加・名前と色の変更、削除確認（MDL-07）を開く。
// 一覧は親から渡されたカテゴリ（定期更新で変わる）を表示し、入力中の値は変えない（第10章）。
// 入力の検証はバックエンドに任せ、応答の理由を欄の下に表示する。
// 送信中は閉じる・Esc を受けない（送信の結果が分からなくなるため）
const props = defineProps<{ categories: Category[] }>()
const emit = defineEmits<{
  close: []
  added: [category: Category]
  updated: [category: Category]
  deleted: [id: number]
  /** 対象が既に無かった（404）。一覧を取り直す */
  missing: []
}>()

type Errors = { name?: string; color?: string; form?: string }

/** 失敗の応答を、欄ごとの理由と全体の文言に分ける */
function toErrors(e: unknown): Errors {
  if (e instanceof ApiError && e.fields && (e.fields.name || e.fields.color)) {
    return { name: e.fields.name, color: e.fields.color }
  }
  if (e instanceof ApiError && e.status === 404) return { form: 'このカテゴリは削除されています。' }
  return { form: '保存できませんでした。' }
}

// 追加欄。色の初期選択は、開いたときと追加に成功したときだけ求める（入力中の値は定期更新で変えない）
const newName = ref('')
const newColor = ref(initialColor(props.categories.map((c) => c.color)))
const addErrors = ref<Errors>({})
const adding = ref(false)
const newNameInput = ref<HTMLInputElement | null>(null)

async function add() {
  if (adding.value || saving.value) return
  adding.value = true
  addErrors.value = {}
  try {
    const created = await createCategory({ name: newName.value, color: newColor.value })
    emit('added', created)
    newName.value = ''
    newColor.value = initialColor([...props.categories.map((c) => c.color), created.color])
  } catch (e) {
    addErrors.value = toErrors(e)
  } finally {
    adding.value = false
  }
}

// 編集中の行（同時に1つ）
const editingId = ref<number | null>(null)
const editInput = ref<CategoryInput>({ name: '', color: 'red' })
const editErrors = ref<Errors>({})
const saving = ref(false)

async function startEdit(c: Category) {
  if (saving.value || adding.value) return
  notice.value = ''
  editingId.value = c.id
  editInput.value = { name: c.name, color: c.color }
  editErrors.value = {}
  await nextTick()
  document.getElementById(`cm-edit-name-${c.id}`)?.focus()
}
async function endEdit(id: number) {
  editingId.value = null
  editErrors.value = {}
  await nextTick()
  document.querySelector<HTMLElement>(`[data-edit-id="${id}"]`)?.focus()
}
async function save() {
  const id = editingId.value
  if (id == null || saving.value || adding.value) return
  saving.value = true
  editErrors.value = {}
  try {
    const updated = await updateCategory(id, { ...editInput.value })
    emit('updated', updated)
    await endEdit(id)
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      await editTargetGone()
      emit('missing')
    } else {
      editErrors.value = toErrors(e)
    }
  } finally {
    saving.value = false
  }
}

/** 一覧の上に出す知らせ（編集中のカテゴリが無くなったときなど）。行が消えても残すため、行の外に出す */
const notice = ref('')
/** 編集中のカテゴリが無くなった。編集を終えて知らせ、入力位置を追加欄の名前へ移す（消えた行に残さない） */
async function editTargetGone() {
  editingId.value = null
  editErrors.value = {}
  notice.value = 'このカテゴリは削除されています。'
  await nextTick()
  newNameInput.value?.focus()
}

// 定期更新などで編集中のカテゴリが無くなったら、編集を終える（保存中は応答で扱う）
watch(
  () => props.categories,
  (list) => {
    if (editingId.value != null && !saving.value && !list.some((c) => c.id === editingId.value)) {
      void editTargetGone()
    }
  },
)

// 削除確認（MDL-07）。対象は開いた時点のカテゴリに固定する
const deleteTarget = ref<Category | null>(null)
async function cancelDelete() {
  const id = deleteTarget.value?.id
  deleteTarget.value = null
  await nextTick()
  document.querySelector<HTMLElement>(`[data-delete-id="${id}"]`)?.focus()
}
async function onDeleted() {
  const id = deleteTarget.value!.id
  deleteTarget.value = null
  if (editingId.value === id) editingId.value = null
  emit('deleted', id)
  await nextTick()
  newNameInput.value?.focus()
}

const busy = () => adding.value || saving.value
function close() {
  if (!busy()) emit('close')
}
useEscape(close)

onMounted(() => newNameInput.value?.focus())
</script>

<template>
  <div class="overlay">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="category-manager-title" :inert="deleteTarget != null || undefined">
      <div class="title">
        <h2 id="category-manager-title">カテゴリ</h2>
        <button type="button" class="close" aria-label="閉じる" :disabled="adding || saving" @click="close">×</button>
      </div>

      <p v-if="notice" class="failed" role="alert">{{ notice }}</p>
      <p v-if="categories.length === 0" class="empty">カテゴリはまだありません</p>
      <ul v-else class="list">
        <li v-for="c in categories" :key="c.id" :data-testid="`category-${c.id}`">
          <form v-if="editingId === c.id" class="edit" @submit.prevent="save">
            <p v-if="editErrors.form" class="failed" role="alert">{{ editErrors.form }}</p>
            <div class="field">
              <label :for="`cm-edit-name-${c.id}`">名前</label>
              <input
                :id="`cm-edit-name-${c.id}`"
                v-model="editInput.name"
                type="text"
                :disabled="saving"
                :aria-invalid="!!editErrors.name"
                :aria-describedby="editErrors.name ? `cm-edit-name-error-${c.id}` : undefined"
              />
            </div>
            <p v-if="editErrors.name" :id="`cm-edit-name-error-${c.id}`" class="error">{{ editErrors.name }}</p>
            <div class="colors" role="radiogroup" aria-label="色">
              <label v-for="choice in COLOR_CHOICES" :key="choice.value" class="swatch" :title="choice.label">
                <input v-model="editInput.color" type="radio" :name="`cm-edit-color-${c.id}`" :value="choice.value" :aria-label="choice.label" :disabled="saving" />
                <span class="mark" :style="{ background: choice.hex }" aria-hidden="true"></span>
              </label>
            </div>
            <p v-if="editErrors.color" class="error">{{ editErrors.color }}</p>
            <div class="row-actions">
              <button type="submit" class="primary" :disabled="saving || adding">{{ saving ? '保存中…' : '保存' }}</button>
              <button type="button" :disabled="saving" @click="endEdit(c.id)">キャンセル</button>
            </div>
          </form>
          <div v-else class="item">
            <span class="mark" :style="{ background: displayColor(c.color) }" aria-hidden="true"></span>
            <span class="name">{{ c.name }}</span>
            <button type="button" :data-edit-id="c.id" :aria-label="`${c.name}を編集`" :disabled="saving || adding" @click="startEdit(c)">編集</button>
            <button type="button" :data-delete-id="c.id" :aria-label="`${c.name}を削除`" :disabled="saving || adding" @click="deleteTarget = c">削除</button>
          </div>
        </li>
      </ul>

      <form class="new" @submit.prevent="add">
        <h3>新しいカテゴリ</h3>
        <p v-if="addErrors.form" class="failed" role="alert">{{ addErrors.form }}</p>
        <div class="field">
          <label for="cm-new-name">名前</label>
          <input
            id="cm-new-name"
            ref="newNameInput"
            v-model="newName"
            type="text"
            :disabled="adding"
            :aria-invalid="!!addErrors.name"
            :aria-describedby="addErrors.name ? 'cm-new-name-error' : undefined"
          />
        </div>
        <p v-if="addErrors.name" id="cm-new-name-error" class="error">{{ addErrors.name }}</p>
        <div class="colors" role="radiogroup" aria-label="色">
          <label v-for="choice in COLOR_CHOICES" :key="choice.value" class="swatch" :title="choice.label">
            <input v-model="newColor" type="radio" name="cm-new-color" :value="choice.value" :aria-label="choice.label" :disabled="adding" />
            <span class="mark" :style="{ background: choice.hex }" aria-hidden="true"></span>
          </label>
        </div>
        <p v-if="addErrors.color" class="error">{{ addErrors.color }}</p>
        <div class="row-actions">
          <button type="submit" class="primary" :disabled="adding || saving">{{ adding ? '追加中…' : '追加' }}</button>
        </div>
      </form>
    </div>
    <CategoryDeleteDialog v-if="deleteTarget" :category="deleteTarget" @cancel="cancelDelete" @deleted="onDeleted" />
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
  width: min(480px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
.title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
h2 {
  margin: 0;
  font-size: 1.1rem;
}
h3 {
  margin: 0 0 8px;
  font-size: 1rem;
}
.empty {
  color: #616161;
}
.list {
  margin: 0;
  padding: 0 0 12px;
  border-bottom: 1px solid #ddd;
  list-style: none;
}
.list li {
  padding: 6px 0;
}
.item {
  display: flex;
  align-items: center;
  gap: 8px;
}
.name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.mark {
  display: inline-block;
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 3px;
}
.new {
  padding-top: 12px;
}
.field {
  display: flex;
  align-items: center;
  gap: 8px;
}
.field input {
  flex: 1;
  padding: 4px 8px;
  border: 1px solid #bbb;
  border-radius: 4px;
}
.colors {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.swatch {
  display: flex;
  align-items: center;
  gap: 2px;
  cursor: pointer;
}
.swatch .mark {
  width: 18px;
  height: 18px;
}
.error {
  margin: 4px 0 0;
  color: #c62828;
  font-size: 0.9rem;
}
.failed {
  margin: 0 0 8px;
  padding: 6px 10px;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
.row-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
button {
  padding: 4px 12px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.close {
  padding: 0 8px;
  font-size: 1.2rem;
}
.primary {
  border-color: #1565c0;
  background: #1565c0;
  color: #fff;
}
button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
