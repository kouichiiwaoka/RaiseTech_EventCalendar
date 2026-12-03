-- データベース設計書 第5章の初期カテゴリ
-- name_key は name をNFKC正規化し英字を小文字にした値。この3件は正規化しても変わらないため name と同じ値を入れる
-- +goose Up
INSERT INTO categories (name, name_key, color) VALUES
    ('仕事', '仕事', 'blue'),
    ('プライベート', 'プライベート', 'green'),
    ('学習', '学習', 'orange');

-- +goose Down
DELETE FROM categories WHERE name_key IN ('仕事', 'プライベート', '学習');
