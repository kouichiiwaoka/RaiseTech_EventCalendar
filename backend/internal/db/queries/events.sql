-- 予定のSQL。deleted_at の条件の付け忘れを防ぐため、有効な予定用（Active）とゴミ箱用（Trash）に分ける（データベース設計書 第4.5節）。
-- NOW() は接続のタイムゾーン（日本時間、internal/dbconn）で求まり、保存している日時と同じ基準になる。

-- ===== 有効な予定（deleted_at IS NULL） =====

-- name: ListActiveSingleEventsInRange :many
-- 期間に重なる単発の予定（データベース設計書 第4.1節・第4.2節 手順1）。range_end はその時刻を含まない。
SELECT * FROM events
WHERE deleted_at IS NULL
  AND repeat_type = 'none'
  AND start_at < sqlc.arg(range_end)
  AND end_at > sqlc.arg(range_start)
ORDER BY start_at, id;

-- name: ListActiveRepeatingEventsBefore :many
-- 期間の終わりより前に始まる繰り返し予定（第4.2節 手順2）。終了日では除外しない。
SELECT * FROM events
WHERE deleted_at IS NULL
  AND repeat_type <> 'none'
  AND start_at < sqlc.arg(range_end)
ORDER BY id;

-- name: ListActiveExceptionKeysBefore :many
-- 上の繰り返し予定が持つ例外の回（第4.2節 手順3）。規則から求めた回をこの組で除く。
SELECT x.event_id, x.original_start_at
FROM event_exceptions x
JOIN events e ON e.id = x.event_id
WHERE e.deleted_at IS NULL
  AND e.repeat_type <> 'none'
  AND e.start_at < sqlc.arg(range_end);

-- name: ListActiveChangedExceptionsInRange :many
-- 変更した回のうち期間に重なるもの（第4.2節 手順3・4）。親もその回も削除されていないものに限る。
SELECT sqlc.embed(x), sqlc.embed(e)
FROM event_exceptions x
JOIN events e ON e.id = x.event_id
WHERE e.deleted_at IS NULL
  AND x.deleted_at IS NULL
  AND x.title IS NOT NULL
  AND x.start_at < sqlc.arg(range_end)
  AND x.end_at > sqlc.arg(range_start);

-- name: GetActiveEvent :one
SELECT * FROM events
WHERE id = ? AND deleted_at IS NULL;

-- name: GetActiveEventForUpdate :one
-- 規則の変更と「この予定のみ」の操作が同時に行われても、無効な例外が残らないよう親の行をロックする。
SELECT * FROM events
WHERE id = ? AND deleted_at IS NULL
FOR UPDATE;

-- name: CreateEvent :execlastid
INSERT INTO events (title, description, all_day, start_at, end_at, category_id,
                    repeat_type, repeat_weekdays, repeat_end_type, repeat_until, repeat_count)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: UpdateActiveEvent :exec
UPDATE events
SET title = ?, description = ?, all_day = ?, start_at = ?, end_at = ?, category_id = ?,
    repeat_type = ?, repeat_weekdays = ?, repeat_end_type = ?, repeat_until = ?, repeat_count = ?
WHERE id = ? AND deleted_at IS NULL;

-- name: SoftDeleteActiveEvent :execrows
-- 単発の予定の削除・すべての予定の削除。例外の行はそのまま残す（第4.3節）。
UPDATE events SET deleted_at = NOW()
WHERE id = ? AND deleted_at IS NULL;

-- name: DeleteExceptionsOfEvent :exec
-- 規則か開始日時を変えたとき、ゴミ箱にある回も含めて例外を破棄する（第4.3節）。
DELETE FROM event_exceptions WHERE event_id = ?;

-- name: GetException :one
SELECT * FROM event_exceptions
WHERE event_id = ? AND original_start_at = ?;

-- name: InsertExceptionContent :exec
INSERT INTO event_exceptions (event_id, original_start_at, title, description, all_day, start_at, end_at, category_id)
VALUES (?, ?, ?, ?, ?, ?, ?, ?);

-- name: UpdateExceptionContent :exec
UPDATE event_exceptions
SET title = ?, description = ?, all_day = ?, start_at = ?, end_at = ?, category_id = ?
WHERE id = ?;

-- name: InsertExceptionDeleted :exec
INSERT INTO event_exceptions (event_id, original_start_at, deleted_at)
VALUES (?, ?, NOW());

-- name: MarkExceptionDeleted :exec
-- 変更内容があれば残す（第4.3節）。
UPDATE event_exceptions SET deleted_at = NOW() WHERE id = ?;

-- ===== ゴミ箱（削除から30日以内） =====

-- name: ListTrashEvents :many
SELECT * FROM events
WHERE deleted_at >= NOW() - INTERVAL 30 DAY;

-- name: ListTrashExceptions :many
-- 「この予定のみ」で削除した回。繰り返し全体が削除されていないものに限る（第4.5節）。
SELECT sqlc.embed(x), sqlc.embed(e)
FROM event_exceptions x
JOIN events e ON e.id = x.event_id
WHERE x.deleted_at >= NOW() - INTERVAL 30 DAY
  AND e.deleted_at IS NULL;

-- name: GetTrashEventForUpdate :one
SELECT * FROM events
WHERE id = ? AND deleted_at >= NOW() - INTERVAL 30 DAY
FOR UPDATE;

-- name: RestoreTrashEvent :exec
UPDATE events SET deleted_at = NULL WHERE id = ?;

-- name: GetTrashExceptionForUpdate :one
SELECT * FROM event_exceptions
WHERE event_id = ? AND original_start_at = ?
  AND deleted_at >= NOW() - INTERVAL 30 DAY
FOR UPDATE;

-- name: RestoreTrashException :exec
UPDATE event_exceptions SET deleted_at = NULL WHERE id = ?;

-- name: DeleteException :exec
-- 変更内容のない回の復元では、行ごと消してその回を元に戻す（第4.5節）。
DELETE FROM event_exceptions WHERE id = ?;

-- name: PurgeExpiredEvents :execrows
-- 削除から30日を過ぎた予定を完全に削除する。例外の行は外部キーで一緒に消える。
-- 「この予定のみ」の削除の行は、消すとその回が再び表示されるため残す（第4.5節）。
DELETE FROM events
WHERE deleted_at < NOW() - INTERVAL 30 DAY;

-- ===== キーワード検索（データベース設計書 第4.4節） =====
-- pattern・desc_pattern には同じ値（LikePattern、internal/event）を渡す。説明は NULL を取りうるため別の引数にしている。エスケープ文字は '!'。照合順序は列の utf8mb4_0900_ai_ci のまま。

-- name: SearchActiveEventIDs :many
-- タイトル・説明が一致する有効な予定のID。
SELECT id FROM events
WHERE deleted_at IS NULL
  AND (title LIKE sqlc.arg(pattern) ESCAPE '!' OR description LIKE sqlc.arg(desc_pattern) ESCAPE '!');

-- name: SearchActiveEvents :many
-- タイトル・説明が一致する有効な予定（期間なしの検索）。
SELECT * FROM events
WHERE deleted_at IS NULL
  AND (title LIKE sqlc.arg(pattern) ESCAPE '!' OR description LIKE sqlc.arg(desc_pattern) ESCAPE '!')
ORDER BY start_at, id;

-- name: SearchActiveChangedExceptions :many
-- 変更した回のうち、変更後のタイトル・説明が一致するもの。親もその回も削除されていないものに限る。
-- 変更した回の説明がNULLなら説明なしとして扱い、親の説明では照合しない。
SELECT sqlc.embed(x), sqlc.embed(e)
FROM event_exceptions x
JOIN events e ON e.id = x.event_id
WHERE e.deleted_at IS NULL
  AND x.deleted_at IS NULL
  AND x.title IS NOT NULL
  AND (x.title LIKE sqlc.arg(pattern) ESCAPE '!' OR x.description LIKE sqlc.arg(desc_pattern) ESCAPE '!');
