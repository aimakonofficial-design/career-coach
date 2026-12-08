-- Plan for Phase 2, item ACT1 (the owner's decision of 2026-12-08, decision 0024): a learner's
-- last activity in a lesson, which orders their place (resume rule 1, the course page's
-- Continue). `updated_at` keeps meaning "the row changed": a draft saved to a completed lesson
-- changes the row and is not activity.

-- DropIndex
DROP INDEX "lesson_progress_user_id_updated_at_idx";

-- AlterTable
ALTER TABLE "lesson_progress" ADD COLUMN     "activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Written by hand: rows that exist take their last change as their last activity. Before L3a
-- every save came with a Run, so for those rows the two are the same; both are the database's
-- UTC clock. `last_run.at` is not used: it is the app's clock (TEST_NOW on the fixture server).
UPDATE "lesson_progress" SET "activity_at" = "updated_at";

-- CreateIndex
CREATE INDEX "lesson_progress_user_id_activity_at_idx" ON "lesson_progress"("user_id", "activity_at" DESC);
