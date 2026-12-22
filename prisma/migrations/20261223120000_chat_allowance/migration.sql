BEGIN;

-- CreateEnum
CREATE TYPE "AttemptState" AS ENUM ('RESERVED', 'COMMITTED', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "ChatRequest" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,

    CONSTRAINT "ChatRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationAttempt" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "state" "AttemptState" NOT NULL DEFAULT 'RESERVED',
    "dayIst" DATE NOT NULL,
    "slot" SMALLINT,
    "reservedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3),
    "requestedModel" TEXT NOT NULL,
    "returnedModel" TEXT,
    "provider" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "thinkingTokens" INTEGER,
    "cachedTokens" INTEGER,
    "totalTokens" INTEGER,
    "costUsd" DECIMAL(65,30),

    CONSTRAINT "GenerationAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatRequest_conversationId_idx" ON "ChatRequest"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatRequest_id_ownerId_key" ON "ChatRequest"("id", "ownerId");

-- CreateIndex
CREATE INDEX "GenerationAttempt_requestId_reservedAt_idx" ON "GenerationAttempt"("requestId", "reservedAt");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationAttempt_ownerId_dayIst_slot_key" ON "GenerationAttempt"("ownerId", "dayIst", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_id_ownerId_key" ON "Conversation"("id", "ownerId");

-- AddForeignKey
ALTER TABLE "ChatRequest" ADD CONSTRAINT "ChatRequest_conversationId_ownerId_fkey" FOREIGN KEY ("conversationId", "ownerId") REFERENCES "Conversation"("id", "ownerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GenerationAttempt" ADD CONSTRAINT "GenerationAttempt_requestId_ownerId_fkey" FOREIGN KEY ("requestId", "ownerId") REFERENCES "ChatRequest"("id", "ownerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- D19. Failed and expired attempts keep their usage but release their slot.
-- PostgreSQL permits multiple NULL slots in the owner/day/slot unique index.
ALTER TABLE "GenerationAttempt"
    ADD CONSTRAINT "Attempt_day" CHECK (
        "dayIst" = ("reservedAt" AT TIME ZONE 'Asia/Kolkata')::date
    ),
    ADD CONSTRAINT "Attempt_slot" CHECK (
        ("slot" IS NOT NULL) = ("state" IN ('RESERVED', 'COMMITTED'))
        AND ("slot" IS NULL OR "slot" BETWEEN 1 AND 3)
    ),
    ADD CONSTRAINT "Attempt_window" CHECK (
        "expiresAt" > "reservedAt"
        AND ("finishedAt" IS NULL) = ("state" = 'RESERVED')
        AND ("finishedAt" IS NULL OR "finishedAt" >= "reservedAt")
        AND ("state" <> 'COMMITTED' OR "finishedAt" < "expiresAt")
        AND ("state" <> 'EXPIRED' OR "finishedAt" >= "expiresAt")
    ),
    ADD CONSTRAINT "Attempt_usage" CHECK (
        "promptTokens" >= 0 AND "completionTokens" >= 0 AND "totalTokens" >= 0
        AND "cachedTokens" >= 0 AND "thinkingTokens" >= 0 AND "costUsd" >= 0
        AND "thinkingTokens" <= "completionTokens" AND "cachedTokens" <= "promptTokens"
    );

-- One outstanding reservation or committed success per logical request, across days.
CREATE UNIQUE INDEX "GenerationAttempt_occupied_request_key"
    ON "GenerationAttempt" ("requestId") WHERE "slot" IS NOT NULL;

COMMIT;
