-- CreateEnum
CREATE TYPE "GrantAction" AS ENUM ('admin', 'enroll');

-- CreateTable
CREATE TABLE "access_grants" (
    "id" TEXT NOT NULL,
    "granted_by" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "action" "GrantAction" NOT NULL,
    "track_id" TEXT,
    "subject_user_id" TEXT,
    "changed" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_grants_subject_user_id_idx" ON "access_grants"("subject_user_id");

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_subject_user_id_fkey" FOREIGN KEY ("subject_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Written by hand (Prisma does not model CHECK constraints): a row always says who, and
-- names a track exactly when it records an enrolment.
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_granted_by_check" CHECK (btrim("granted_by") <> '');
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_command_check" CHECK (btrim("command") <> '');
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_track_check" CHECK (("action" = 'enroll') = ("track_id" IS NOT NULL));
