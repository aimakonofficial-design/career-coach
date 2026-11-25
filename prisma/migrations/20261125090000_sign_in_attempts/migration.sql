-- CreateEnum
CREATE TYPE "SignInAttemptKind" AS ENUM ('address', 'ip', 'global');

-- CreateTable
CREATE TABLE "sign_in_attempts" (
    "id" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "kind" "SignInAttemptKind" NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sign_in_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sign_in_attempts_window_start_idx" ON "sign_in_attempts"("window_start");

-- CreateIndex
CREATE UNIQUE INDEX "sign_in_attempts_key_hash_kind_window_start_key" ON "sign_in_attempts"("key_hash", "kind", "window_start");


-- Written by hand: Prisma's schema cannot express CHECK constraints, and its drift check
-- ignores them. A row exists only once it has been hit, and a key is a SHA-256 HMAC in
-- lower-case hex, so nothing else (an address, an IP) can be stored in the column.
ALTER TABLE "sign_in_attempts" ADD CONSTRAINT "sign_in_attempts_count_check" CHECK ("count" >= 1);
ALTER TABLE "sign_in_attempts" ADD CONSTRAINT "sign_in_attempts_key_hash_check" CHECK ("key_hash" ~ '^[0-9a-f]{64}$');
