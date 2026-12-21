-- Initial offline diff plus PostgreSQL checks and a non-null event array.
BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ChallengePurpose" AS ENUM ('SIGNUP', 'LOGIN');

-- CreateEnum
CREATE TYPE "RateOperation" AS ENUM ('REQUEST_CODE', 'VERIFY_CODE');

-- CreateEnum
CREATE TYPE "RateScope" AS ENUM ('EMAIL', 'IP');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "User_email_normalized" CHECK ("email" <> '' AND "email" = lower(btrim("email"))),
    CONSTRAINT "User_name_normalized" CHECK ("name" <> '' AND "name" = lower(btrim("name"))),
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailCodeChallenge" (
    "email" TEXT NOT NULL,
    "challengeId" UUID NOT NULL,
    "purpose" "ChallengePurpose" NOT NULL,
    "pendingName" TEXT,
    "codeDigest" BYTEA,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Challenge_email_normalized" CHECK ("email" <> '' AND "email" = lower(btrim("email"))),
    CONSTRAINT "Challenge_signup_name" CHECK ("pendingName" IS NULL OR
        ("purpose" = 'SIGNUP' AND "pendingName" <> '' AND "pendingName" = lower(btrim("pendingName")))),
    CONSTRAINT "Challenge_digest_length" CHECK (octet_length("codeDigest") = 32),
    CONSTRAINT "Challenge_expiry" CHECK ("expiresAt" = "issuedAt" + INTERVAL '5 minutes'),
    CONSTRAINT "Challenge_attempts" CHECK ("failedAttempts" BETWEEN 0 AND 5 AND
        ("failedAttempts" < 5 OR "codeDigest" IS NULL)),
    CONSTRAINT "EmailCodeChallenge_pkey" PRIMARY KEY ("email")
);

-- CreateTable
CREATE TABLE "Session" (
    "tokenDigest" BYTEA NOT NULL,
    "userId" UUID NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActiveAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_digest_length" CHECK (octet_length("tokenDigest") = 32),
    CONSTRAINT "Session_activity_order" CHECK ("lastActiveAt" >= "issuedAt"),
    CONSTRAINT "Session_pkey" PRIMARY KEY ("tokenDigest")
);

-- CreateTable
CREATE TABLE "AuthRateLimit" (
    "operation" "RateOperation" NOT NULL,
    "scope" "RateScope" NOT NULL,
    "subjectDigest" BYTEA NOT NULL,
    "admittedAt" TIMESTAMPTZ(3)[] NOT NULL DEFAULT ARRAY[]::TIMESTAMPTZ(3)[],

    CONSTRAINT "Rate_digest_length" CHECK (octet_length("subjectDigest") = 32),
    CONSTRAINT "Rate_events_valid" CHECK (array_position("admittedAt", NULL) IS NULL),
    CONSTRAINT "Rate_capacity" CHECK (cardinality("admittedAt") <= CASE
        WHEN "operation" = 'REQUEST_CODE' AND "scope" = 'EMAIL' THEN 3
        WHEN "operation" = 'REQUEST_CODE' AND "scope" = 'IP' THEN 15
        WHEN "operation" = 'VERIFY_CODE' AND "scope" = 'EMAIL' THEN 10
        ELSE 50 END),
    CONSTRAINT "AuthRateLimit_pkey" PRIMARY KEY ("operation","scope","subjectDigest")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "EmailCodeChallenge_challengeId_key" ON "EmailCodeChallenge"("challengeId");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
