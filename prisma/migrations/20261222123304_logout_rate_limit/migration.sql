-- D14. Keep the enum addition and replacement check atomic on PostgreSQL 17.
BEGIN;

ALTER TYPE "RateOperation" ADD VALUE 'LOGOUT';

-- The new enum value cannot be used as a typed literal until COMMIT.
-- Compare its label as text. Reject unknown pairs even for empty arrays.
ALTER TABLE "AuthRateLimit"
    DROP CONSTRAINT "Rate_capacity",
    ADD CONSTRAINT "Rate_capacity" CHECK (
        CASE
            WHEN "operation" = 'REQUEST_CODE' AND "scope" = 'EMAIL' THEN cardinality("admittedAt") <= 3
            WHEN "operation" = 'REQUEST_CODE' AND "scope" = 'IP' THEN cardinality("admittedAt") <= 15
            WHEN "operation" = 'VERIFY_CODE' AND "scope" = 'EMAIL' THEN cardinality("admittedAt") <= 10
            WHEN "operation" = 'VERIFY_CODE' AND "scope" = 'IP' THEN cardinality("admittedAt") <= 50
            WHEN "operation"::text = 'LOGOUT' AND "scope" = 'IP' THEN cardinality("admittedAt") <= 30
            ELSE FALSE
        END
    );

COMMIT;
