-- データベース設計書 第3章のテーブル定義
-- +goose Up
CREATE TABLE categories (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name       VARCHAR(30)     NOT NULL,
    -- 同名判定用。照合順序による同一視（濁点の有無など）を避けるため utf8mb4_bin にする
    name_key   VARCHAR(120)    NOT NULL COLLATE utf8mb4_bin,
    color      VARCHAR(20)     NOT NULL,
    created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_categories_name_key (name_key),
    CONSTRAINT chk_categories_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT chk_categories_color CHECK (color IN ('red', 'orange', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'))
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE events (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    title           VARCHAR(100)    NOT NULL,
    description     VARCHAR(2000)   NULL,
    all_day         BOOLEAN         NOT NULL DEFAULT FALSE,
    start_at        DATETIME        NOT NULL,
    end_at          DATETIME        NOT NULL,
    category_id     BIGINT UNSIGNED NULL,
    repeat_type     ENUM('none', 'daily', 'weekly', 'monthly', 'yearly') NOT NULL DEFAULT 'none',
    repeat_weekdays SET('SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA') NULL,
    repeat_end_type ENUM('none', 'until', 'count') NULL,
    repeat_until    DATE            NULL,
    repeat_count    SMALLINT UNSIGNED NULL,
    deleted_at      DATETIME        NULL,
    created_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    -- category_id は外部キーの参照動作（ON DELETE SET NULL）を持つため CHECK に含めない
    CONSTRAINT fk_events_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE SET NULL,
    INDEX idx_events_range (start_at, end_at),
    INDEX idx_events_deleted_at (deleted_at),
    CONSTRAINT chk_events_title CHECK (CHAR_LENGTH(TRIM(title)) > 0),
    CONSTRAINT chk_events_period CHECK (end_at > start_at),
    CONSTRAINT chk_events_all_day CHECK (all_day = FALSE OR (TIME(start_at) = '00:00:00' AND TIME(end_at) = '23:59:59')),
    CONSTRAINT chk_events_weekdays CHECK ((repeat_type = 'weekly') = (repeat_weekdays IS NOT NULL AND repeat_weekdays <> '')),
    CONSTRAINT chk_events_end_type CHECK ((repeat_type = 'none') = (repeat_end_type IS NULL)),
    CONSTRAINT chk_events_until CHECK ((COALESCE(repeat_end_type, '') = 'until') = (repeat_until IS NOT NULL)),
    CONSTRAINT chk_events_count CHECK ((COALESCE(repeat_end_type, '') = 'count') = (repeat_count IS NOT NULL)),
    CONSTRAINT chk_events_count_range CHECK (repeat_count IS NULL OR repeat_count BETWEEN 1 AND 999)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE event_exceptions (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    event_id          BIGINT UNSIGNED NOT NULL,
    original_start_at DATETIME        NOT NULL,
    deleted_at        DATETIME        NULL,
    title             VARCHAR(100)    NULL,
    description       VARCHAR(2000)   NULL,
    all_day           BOOLEAN         NULL,
    start_at          DATETIME        NULL,
    end_at            DATETIME        NULL,
    category_id       BIGINT UNSIGNED NULL,
    created_at        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_event_exceptions_occurrence (event_id, original_start_at),
    CONSTRAINT fk_event_exceptions_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE,
    CONSTRAINT fk_event_exceptions_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE SET NULL,
    INDEX idx_event_exceptions_range (start_at, end_at),
    INDEX idx_event_exceptions_deleted_at (deleted_at),
    CONSTRAINT chk_event_exceptions_fields CHECK ((title IS NULL) = (all_day IS NULL) AND (title IS NULL) = (start_at IS NULL) AND (title IS NULL) = (end_at IS NULL)),
    CONSTRAINT chk_event_exceptions_change CHECK (title IS NOT NULL OR deleted_at IS NOT NULL),
    CONSTRAINT chk_event_exceptions_period CHECK (end_at IS NULL OR end_at > start_at),
    CONSTRAINT chk_event_exceptions_all_day CHECK (all_day IS NULL OR all_day = FALSE OR (TIME(start_at) = '00:00:00' AND TIME(end_at) = '23:59:59'))
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- +goose Down
DROP TABLE event_exceptions;
DROP TABLE events;
DROP TABLE categories;
