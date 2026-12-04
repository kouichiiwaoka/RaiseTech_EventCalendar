-- name: ListCategories :many
SELECT id, name, color, created_at, updated_at
FROM categories
ORDER BY created_at, id;

-- name: GetCategory :one
SELECT id, name, color, created_at, updated_at
FROM categories
WHERE id = ?;

-- name: CreateCategory :execlastid
INSERT INTO categories (name, name_key, color)
VALUES (?, ?, ?);

-- name: UpdateCategory :exec
UPDATE categories
SET name = ?, name_key = ?, color = ?
WHERE id = ?;

-- name: DeleteCategory :execrows
DELETE FROM categories
WHERE id = ?;

-- name: CountCategoryUsage :one
-- カテゴリ削除で影響する予定の件数（データベース設計書 第4.3節）。
-- ゴミ箱の予定は除く。本体または有効な例外がこのカテゴリの予定を、予定IDの重複なしで数える。
SELECT COUNT(*)
FROM events e
WHERE e.deleted_at IS NULL
  AND (
    e.category_id = sqlc.arg(category_id)
    OR EXISTS (
      SELECT 1
      FROM event_exceptions x
      WHERE x.event_id = e.id
        AND x.deleted_at IS NULL
        AND x.category_id = sqlc.arg(category_id)
    )
  );
