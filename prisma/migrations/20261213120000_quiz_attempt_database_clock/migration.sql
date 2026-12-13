-- Plan for Phase 2, item CK1 (issue #176): a pass is stamped by the database's clock, as a
-- lesson's `activity_at` is, so a learner's place compares the two by one clock. Prisma sends
-- no value for the column now; `taken_at` stays the app's clock. Rows that exist keep the time
-- they were stored with, the app's clock at the time.

-- AlterTable
ALTER TABLE "quiz_attempts" ALTER COLUMN "created_at" SET DEFAULT timezone('UTC'::text, now());
