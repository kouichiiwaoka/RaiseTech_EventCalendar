-- name: ListCategories :many
SELECT id, name, color, created_at, updated_at
FROM categories
ORDER BY created_at, id;
