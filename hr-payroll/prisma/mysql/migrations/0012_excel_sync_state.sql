-- CreateTable
CREATE TABLE `ExcelSyncState` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `url` TEXT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `minutes` INTEGER NOT NULL DEFAULT 10,
    `lastAt` DATETIME(3) NULL,
    `lastOk` BOOLEAN NULL,
    `lastMessage` TEXT NULL,
    `lastHash` VARCHAR(191) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

