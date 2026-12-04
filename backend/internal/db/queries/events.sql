-- 繰り返し・ゴミ箱は未実装のため、有効（deleted_at IS NULL）な単発の予定（repeat_type = 'none'）だけを扱う。

-- name: ListSingleEventsInRange :many
-- 期間に重なる予定（データベース設計書 第4.1節）。range_end はその時刻を含まない。
SELECT id, title, description, all_day, start_at, end_at, category_id
FROM events
WHERE deleted_at IS NULL
  AND repeat_type = 'none'
  AND start_at < sqlc.arg(range_end)
  AND end_at > sqlc.arg(range_start)
ORDER BY start_at, id;

-- name: GetActiveSingleEvent :one
SELECT id, title, description, all_day, start_at, end_at, category_id
FROM events
WHERE id = ?
  AND deleted_at IS NULL
  AND repeat_type = 'none';

-- name: CreateEvent :execlastid
INSERT INTO events (title, description, all_day, start_at, end_at, category_id)
VALUES (?, ?, ?, ?, ?, ?);

-- name: UpdateActiveSingleEvent :exec
UPDATE events
SET title = ?, description = ?, all_day = ?, start_at = ?, end_at = ?, category_id = ?
WHERE id = ?
  AND deleted_at IS NULL
  AND repeat_type = 'none';
