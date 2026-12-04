-- ============================================================
-- TOP10 CARGAS - Esquema MySQL / MariaDB para InfinityFree
-- Compatible con phpMyAdmin (Importar -> archivo .sql)
-- ============================================================

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET time_zone = "+00:00";

CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `password` VARCHAR(255) NOT NULL DEFAULT '',
  `phone` VARCHAR(100) NOT NULL DEFAULT '',
  `company` VARCHAR(255) NOT NULL DEFAULT '',
  `cpf_cnpj` VARCHAR(50) NOT NULL DEFAULT '',
  `role` VARCHAR(50) NOT NULL DEFAULT 'client',
  `avatar` LONGTEXT NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `updated_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_users_email` (`email`),
  KEY `idx_users_role` (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `quotes` (
  `id` VARCHAR(191) NOT NULL,
  `client_id` VARCHAR(191) NOT NULL,
  `client_name` VARCHAR(255) NOT NULL,
  `client_email` VARCHAR(191) NOT NULL DEFAULT '',
  `client_phone` VARCHAR(100) NOT NULL DEFAULT '',
  `created_at` VARCHAR(64) NOT NULL,
  `updated_at` VARCHAR(64) NOT NULL,
  `modality` VARCHAR(50) NOT NULL DEFAULT 'rodoviario',
  `dimensions_json` LONGTEXT NOT NULL,
  `weight` DOUBLE NOT NULL DEFAULT 0,
  `package_image` LONGTEXT NULL,
  `origin` TEXT NOT NULL,
  `destination` TEXT NOT NULL,
  `package_count` INT NOT NULL DEFAULT 1,
  `description` TEXT NOT NULL,
  `is_fragile` TINYINT(1) NOT NULL DEFAULT 0,
  `declared_value` DOUBLE NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'PENDIENTE_ANALISIS',
  `delivery_stage` VARCHAR(64) NOT NULL DEFAULT 'cotacao',
  `proposal_json` LONGTEXT NULL,
  `history_json` LONGTEXT NOT NULL,
  `client_decision_date` VARCHAR(64) NULL,
  `client_notes` TEXT NULL,
  `denial_reason` TEXT NULL,
  `reanalysis_notes` TEXT NULL,
  `completed_at` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_quotes_client_id` (`client_id`),
  KEY `idx_quotes_status` (`status`),
  KEY `idx_quotes_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `messages` (
  `id` VARCHAR(191) NOT NULL,
  `sender_id` VARCHAR(191) NOT NULL,
  `sender_name` VARCHAR(255) NOT NULL,
  `sender_role` VARCHAR(50) NOT NULL DEFAULT 'client',
  `recipient_id` VARCHAR(191) NOT NULL,
  `text` TEXT NOT NULL,
  `timestamp` VARCHAR(64) NOT NULL,
  `read` TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_messages_pair` (`sender_id`, `recipient_id`),
  KEY `idx_messages_timestamp` (`timestamp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
