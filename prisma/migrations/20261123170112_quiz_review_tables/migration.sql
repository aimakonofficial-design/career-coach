-- CreateTable
CREATE TABLE "quiz_attempts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "score" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "taken_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_items" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "question_ref" TEXT NOT NULL,
    "item_hash" TEXT NOT NULL,
    "due_at" TIMESTAMP(3) NOT NULL,
    "interval_days" INTEGER NOT NULL DEFAULT 0,
    "ease" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "repetitions" INTEGER NOT NULL DEFAULT 0,
    "last_reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quiz_attempts_user_id_course_id_taken_at_idx" ON "quiz_attempts"("user_id", "course_id", "taken_at" DESC);

-- CreateIndex
CREATE INDEX "quiz_attempts_user_id_taken_at_idx" ON "quiz_attempts"("user_id", "taken_at");

-- CreateIndex
CREATE INDEX "review_items_user_id_due_at_idx" ON "review_items"("user_id", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "review_items_user_id_question_ref_key" ON "review_items"("user_id", "question_ref");

-- CreateIndex
CREATE UNIQUE INDEX "projects_user_id_course_id_key" ON "projects"("user_id", "course_id");

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Written by hand: Prisma's schema cannot express CHECK constraints, and its drift check
-- ignores them. A score is out of a quiz's ten items; a review reference names a course and
-- a question's position, 0 to 9; and every text or jsonb column a request can fill has a
-- size limit. `answers` holds at most ten answers of at most 2,000 characters, each of
-- which JSON may write as up to six characters (\u0001); `items` holds at most 40 items of
-- a key, a tick and a link of at most 2,000 characters.
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_course_id_check" CHECK (char_length("course_id") BETWEEN 1 AND 100);
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_score_check" CHECK ("score" BETWEEN 0 AND 10);
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_answers_check" CHECK (jsonb_typeof("answers") = 'array' AND jsonb_array_length("answers") BETWEEN 1 AND 10 AND char_length("answers"::text) <= 130000);

ALTER TABLE "review_items" ADD CONSTRAINT "review_items_question_ref_check" CHECK (char_length("question_ref") <= 102 AND "question_ref" ~ '^w[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*#[0-9]$');
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_item_hash_check" CHECK (char_length("item_hash") BETWEEN 1 AND 64);
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_interval_days_check" CHECK ("interval_days" BETWEEN 0 AND 36500);
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_ease_check" CHECK ("ease" BETWEEN 1.3 AND 10);
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_repetitions_check" CHECK ("repetitions" BETWEEN 0 AND 10000);

ALTER TABLE "projects" ADD CONSTRAINT "projects_course_id_check" CHECK (char_length("course_id") BETWEEN 1 AND 100);
ALTER TABLE "projects" ADD CONSTRAINT "projects_items_check" CHECK (jsonb_typeof("items") = 'object' AND char_length("items"::text) <= 100000);
