-- CreateEnum
CREATE TYPE "LessonStatus" AS ENUM ('started', 'completed');

-- CreateTable
CREATE TABLE "lesson_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "screen_index" INTEGER NOT NULL,
    "content_hash" TEXT,
    "status" "LessonStatus" NOT NULL DEFAULT 'started',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_code" TEXT,
    "code_version" INTEGER NOT NULL DEFAULT 0,
    "last_run" JSONB,
    "first_run_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lesson_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "practice_code" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "task_index" INTEGER NOT NULL,
    "content_hash" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "code_version" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "practice_code_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lesson_progress_user_id_updated_at_idx" ON "lesson_progress"("user_id", "updated_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "lesson_progress_user_id_course_id_screen_index_key" ON "lesson_progress"("user_id", "course_id", "screen_index");

-- CreateIndex
CREATE UNIQUE INDEX "practice_code_user_id_course_id_task_index_key" ON "practice_code"("user_id", "course_id", "task_index");

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practice_code" ADD CONSTRAINT "practice_code_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Written by hand: Prisma's schema cannot express CHECK constraints, and its drift check
-- ignores them. A lesson number is the one in the URL; a lesson is completed exactly when
-- it says when; and every text or jsonb column a request can fill has a size limit (code:
-- 50,000 characters, as the save route allows).
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_screen_index_check" CHECK ("screen_index" BETWEEN 1 AND 9999);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_course_id_check" CHECK (char_length("course_id") BETWEEN 1 AND 100);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_content_hash_check" CHECK (char_length("content_hash") BETWEEN 1 AND 64);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_attempts_check" CHECK ("attempts" >= 0);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_code_version_check" CHECK ("code_version" >= 0);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_last_code_check" CHECK (char_length("last_code") <= 50000);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_last_run_check" CHECK (jsonb_typeof("last_run") = 'object' AND char_length("last_run"::text) <= 500);
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_completed_check" CHECK (("status" = 'completed') = ("completed_at" IS NOT NULL));

-- A practice row exists only once code has been saved, so its version is at least 1.
ALTER TABLE "practice_code" ADD CONSTRAINT "practice_code_task_index_check" CHECK ("task_index" BETWEEN 1 AND 9999);
ALTER TABLE "practice_code" ADD CONSTRAINT "practice_code_course_id_check" CHECK (char_length("course_id") BETWEEN 1 AND 100);
ALTER TABLE "practice_code" ADD CONSTRAINT "practice_code_content_hash_check" CHECK (char_length("content_hash") BETWEEN 1 AND 64);
ALTER TABLE "practice_code" ADD CONSTRAINT "practice_code_code_version_check" CHECK ("code_version" >= 1);
ALTER TABLE "practice_code" ADD CONSTRAINT "practice_code_code_check" CHECK (char_length("code") <= 50000);
