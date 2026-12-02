-- AlterTable
ALTER TABLE `ExtraEntry` ADD COLUMN `syncKey` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `DeductionEntry` ADD COLUMN `syncKey` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `SyncedLeave` (
    `employeeId` VARCHAR(191) NOT NULL,
    `date` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`employeeId`, `date`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `ExtraEntry_syncKey_key` ON `ExtraEntry`(`syncKey`);

-- CreateIndex
CREATE UNIQUE INDEX `DeductionEntry_syncKey_key` ON `DeductionEntry`(`syncKey`);

