-- Plan for Phase 2, item CK2 (the architect's ruling after #194): two timestamps take the
-- database's clock. A lesson row's `activity_at` defaults to the database's UTC clock, so a
-- Prisma `create` that names no value no longer sends the app's; both writers name it already.
-- A pass's `created_at` is the time of its insert, not of its transaction's start: the pass is
-- inserted after it waits on the learner's row, while a lesson write may land. Rows that exist
-- keep the times they were stored with.

-- AlterTable
ALTER TABLE "lesson_progress" ALTER COLUMN "activity_at" SET DEFAULT timezone('UTC'::text, now());

-- AlterTable
ALTER TABLE "quiz_attempts" ALTER COLUMN "created_at" SET DEFAULT timezone('UTC'::text, clock_timestamp());
